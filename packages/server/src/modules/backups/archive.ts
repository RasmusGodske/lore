import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { DatabaseSync } from "node:sqlite";

const run = promisify(execFile);
const git = (args: string[], cwd?: string) => run("git", ["-c", "safe.directory=*", ...args], { cwd, maxBuffer: 64 * 1024 * 1024 });

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;

export interface Manifest { format: 1; created_at: string; lore_version: string; knowledge_bases: { slug: string; main: string | null }[] }

/**
 * One backup is one `.tar.gz`: a consistent snapshot of the database (`lore.db`), a git bundle of every
 * knowledge base with all its branches (`kb/<slug>.bundle`), and a manifest. Secret keys are never
 * included: the database holds secrets only encrypted, and the key stays out of the archive on purpose.
 * Workspaces of open sessions are not included either; they are scratch.
 */
export async function createArchive(o: { db: DatabaseSync; dataDir: string; slugs: string[]; version: string; out: string }): Promise<Manifest> {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "lore-backup-"));
  try {
    fs.mkdirSync(path.join(stage, "kb"));
    o.db.exec(`VACUUM INTO '${path.join(stage, "lore.db").replace(/'/g, "''")}'`);
    const kbs: Manifest["knowledge_bases"] = [];
    for (const slug of o.slugs) {
      const repo = path.join(o.dataDir, "kb", `${slug}.git`);
      if (!fs.existsSync(repo)) continue;
      await git(["--git-dir", repo, "bundle", "create", path.join(stage, "kb", `${slug}.bundle`), "--all"]);
      const main = await git(["--git-dir", repo, "rev-parse", "--verify", "--quiet", "refs/heads/main"]).then((r) => r.stdout.trim(), () => null);
      kbs.push({ slug, main });
    }
    const manifest: Manifest = { format: 1, created_at: new Date().toISOString(), lore_version: o.version, knowledge_bases: kbs };
    fs.writeFileSync(path.join(stage, "manifest.json"), JSON.stringify(manifest, null, 2));
    await run("tar", ["-czf", o.out, "-C", stage, "."]);
    return manifest;
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

/**
 * Rebuild a data directory from an archive: the database, and each knowledge base's bare repository cloned from its
 * bundle (so every branch comes back). The directory must not hold a database already. Browsable checkouts are rebuilt
 * when the server next starts. The key that decrypts saved secrets is not in the archive: without it they come
 * back as "needs re-entering".
 */
export async function restoreArchive(o: { archive: string; dataDir: string; force?: boolean }): Promise<Manifest> {
  if (fs.existsSync(path.join(o.dataDir, "lore.db")) && !o.force) throw new Error(`${o.dataDir} already holds a lore database; restore into an empty directory, or pass --force to replace it`);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "lore-restore-"));
  try {
    // The archive comes from a bucket other people's keys may write to: look at every member before extracting any.
    const listing = (await run("tar", ["-tvzf", o.archive], { maxBuffer: 64 * 1024 * 1024 })).stdout.split("\n").filter(Boolean);
    for (const line of listing) {
      const type = line[0];
      const name = line.split(/\s+/).slice(5).join(" ").replace(/ -> .*$/, "");
      if (type !== "-" && type !== "d") throw new Error(`the archive holds something that is neither a file nor a folder (${line.slice(0, 80)}); refusing to restore it`);
      if (path.isAbsolute(name) || name.split("/").includes("..")) throw new Error(`the archive names a path outside itself (${name}); refusing to restore it`);
    }
    await run("tar", ["-xzf", o.archive, "-C", stage, "--no-same-owner", "--no-same-permissions"]);
    const manifest = JSON.parse(fs.readFileSync(path.join(stage, "manifest.json"), "utf8")) as Manifest;
    if (manifest.format !== 1) throw new Error(`unknown backup format ${manifest.format}`);
    if (!fs.lstatSync(path.join(stage, "lore.db")).isFile()) throw new Error("the archive's lore.db is not a file");
    for (const k of manifest.knowledge_bases) {
      if (!SLUG.test(String(k.slug))) throw new Error(`the archive names a knowledge base '${String(k.slug).slice(0, 60)}', which is not a valid slug; refusing to restore it`);
      if (!fs.lstatSync(path.join(stage, "kb", `${k.slug}.bundle`)).isFile()) throw new Error(`the bundle of '${k.slug}' is not a file`);
    }
    fs.mkdirSync(path.join(o.dataDir, "kb"), { recursive: true });
    for (const k of manifest.knowledge_bases) {
      const target = path.join(o.dataDir, "kb", `${k.slug}.git`);
      fs.rmSync(target, { recursive: true, force: true });
      await git(["clone", "--bare", "--quiet", path.join(stage, "kb", `${k.slug}.bundle`), target]);
      await git(["--git-dir", target, "config", "receive.denyDeletes", "true"]);
      // a clone of a bundle puts branches in refs/heads already (bare), main included
      if (k.main) {
        const got = (await git(["--git-dir", target, "rev-parse", "refs/heads/main"])).stdout.trim();
        if (got !== k.main) throw new Error(`restored main of '${k.slug}' is ${got}, the backup says ${k.main}`);
      }
    }
    for (const f of ["lore.db-wal", "lore.db-shm"]) fs.rmSync(path.join(o.dataDir, f), { force: true });
    fs.copyFileSync(path.join(stage, "lore.db"), path.join(o.dataDir, "lore.db"));
    return manifest;
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}
