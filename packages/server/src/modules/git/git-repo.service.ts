import { Injectable, Logger } from "@nestjs/common";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigService } from "../config";
import { execFile } from "node:child_process";
import { git, gitOrThrow, run } from "./shell";
import { SANDBOX_UID } from "../docker";
import { PushLockService } from "./push-lock.service";

export interface TreeEntry { name: string; path: string; type: "dir" | "file"; size: number | null; last_changed: string | null; changed_by: string | null }
export interface FileContent { path: string; size: number; text: string | null; binary: boolean; too_large: boolean }
export interface CommitInfo { sha: string; at: string; by: string; subject: string; session: string | null }

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } }));
  return out;
}

/** What closing a session did to the knowledge base. */
export type LandingResult =
  | { kind: "none" }
  | { kind: "landed"; sha: string }
  | { kind: "unmerged"; sha: string; branch: string; reason?: string };

export interface LandingRequest {
  slug: string;
  sessionId: string;
  workspace: string;
  baseCommit: string;
  /** The person's email: both git name and email of the commit. */
  email: string;
  message: string;
}

/** The bare repositories of the knowledge bases and the per-session workspaces cloned from them. */
@Injectable()
export class GitRepoService {
  private readonly log = new Logger(GitRepoService.name);
  constructor(private readonly config: ConfigService, private readonly lock: PushLockService) {}

  private dir(slug: string) { return this.config.repoPath(slug); }
  private gitDir(slug: string, args: string[], env: NodeJS.ProcessEnv = {}) { return git(["--git-dir", this.dir(slug), ...args], { env }); }

  exists(slug: string): boolean { return fs.existsSync(path.join(this.dir(slug), "HEAD")); }

  /** Create the bare repository if missing, seed it with the bundle root, and bring the browsable checkout up to date. */
  async ensureRepo(slug: string): Promise<void> {
    const repo = this.dir(slug);
    fs.mkdirSync(this.config.sessionsDir, { recursive: true });
    if (!this.exists(slug)) {
      this.log.log(`creating bare repository for '${slug}' at ${repo}`);
      fs.mkdirSync(repo, { recursive: true });
      await gitOrThrow(["init", "--bare", "--initial-branch=main", repo]);
      await this.seed(slug);
    }
    await gitOrThrow(["--git-dir", repo, "config", "receive.denyDeletes", "true"]);
    await this.refreshMainCheckout(slug);
  }

  /** Remove a knowledge base's repository and checkout from disk. Nothing recoverable stays here; backups are the safety net. */
  deleteRepo(slug: string): void {
    fs.rmSync(this.dir(slug), { recursive: true, force: true });
    fs.rmSync(this.config.mainCheckoutPath(slug), { recursive: true, force: true });
  }

  /**
   * Keep the checkout of main equal to the bare repository's main: a plain clone, reset hard on
   * every landing and on boot, so people can read the knowledge as files. Not a place to write.
   */
  async refreshMainCheckout(slug: string): Promise<void> {
    const dir = this.config.mainCheckoutPath(slug);
    if (!fs.existsSync(path.join(dir, ".git"))) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      await gitOrThrow(["clone", "--quiet", "--branch", "main", this.dir(slug), dir]);
      fs.writeFileSync(path.join(dir, ".git", "lore-read-only"), "This checkout mirrors main and is overwritten on every landing. Write through a session.\n");
    } else {
      await gitOrThrow(["remote", "set-url", "origin", this.dir(slug)], { cwd: dir });
      await gitOrThrow(["fetch", "--quiet", "origin", "main"], { cwd: dir });
      await gitOrThrow(["reset", "--quiet", "--hard", "origin/main"], { cwd: dir });
    }
  }

  private async seed(slug: string): Promise<void> {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lore-seed-"));
    try {
      await gitOrThrow(["clone", "--quiet", this.dir(slug), tmp]);
      const seedDir = this.config.env.LORE_SEED_DIR;
      if (fs.existsSync(seedDir)) fs.cpSync(seedDir, tmp, { recursive: true });
      else fs.writeFileSync(path.join(tmp, "index.md"), '---\ntitle: Knowledge base\nokf_version: "0.2"\n---\n');
      const env = { GIT_AUTHOR_NAME: "lore", GIT_AUTHOR_EMAIL: "lore@localhost", GIT_COMMITTER_NAME: "lore", GIT_COMMITTER_EMAIL: "lore@localhost" };
      await gitOrThrow(["add", "-A"], { cwd: tmp });
      await gitOrThrow(["commit", "--quiet", "-m", "Initial knowledge base"], { cwd: tmp, env });
      await gitOrThrow(["push", "--quiet", "origin", "HEAD:main"], { cwd: tmp });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  async refSha(slug: string, ref: string): Promise<string | null> {
    const r = await this.gitDir(slug, ["rev-parse", "--verify", "--quiet", ref]);
    return r.code === 0 ? r.stdout.trim() : null;
  }

  /**
   * Clone a knowledge base into a fresh workspace for a session. The workspace has no way back to the repository.
   * To fix a side branch, the workspace starts as the **current main merged into that branch**, made here and not by the agent:
   * where the two disagree the files carry conflict markers for the agent to resolve. So a fix can never silently drop what
   * main has gained, and the commit's only parent is what the workspace started from.
   */
  async prepareWorkspace(slug: string, id: string, branch = "main"): Promise<{ baseCommit: string }> {
    const ws = this.config.workspacePath(id);
    if (fs.existsSync(ws)) fs.rmSync(ws, { recursive: true, force: true });
    let from = branch; let temp: string | null = null;
    if (branch !== "main") {
      const tip = await this.refSha(slug, `refs/heads/${branch}`); const main = await this.refSha(slug, "refs/heads/main");
      if (!tip || !main) throw new Error(`'${branch}' or main is missing`);
      const merged = await this.gitDir(slug, ["merge-tree", "--write-tree", "--no-messages", main, tip]);
      if (merged.code > 1) throw new Error(`could not merge main into ${branch}: ${merged.stderr.trim()}`);
      const ident = { GIT_AUTHOR_NAME: "lore", GIT_AUTHOR_EMAIL: "lore@localhost", GIT_COMMITTER_NAME: "lore", GIT_COMMITTER_EMAIL: "lore@localhost" };
      const c = await this.gitDir(slug, ["commit-tree", merged.stdout.trim().split("\n")[0], "-p", tip, "-p", main, "-m", `Main merged into ${branch} to fix it`], ident);
      if (c.code !== 0) throw new Error(`could not prepare the fix: ${c.stderr.trim()}`);
      temp = `fix-merge/${id}`; from = temp;
      await gitOrThrow(["--git-dir", this.dir(slug), "update-ref", `refs/heads/${temp}`, c.stdout.trim()]);
    }
    try { await gitOrThrow(["clone", "--quiet", "--branch", from, this.dir(slug), ws]); }
    finally { if (temp) await this.gitDir(slug, ["update-ref", "-d", `refs/heads/${temp}`]); }
    const baseCommit = (await gitOrThrow(["rev-parse", "HEAD"], { cwd: ws })).trim();
    await gitOrThrow(["checkout", "--quiet", "-b", `session/${id}`], { cwd: ws });
    await gitOrThrow(["remote", "set-url", "origin", "unreachable:no-network"], { cwd: ws });
    await gitOrThrow(["config", "user.name", `session ${id}`], { cwd: ws });
    await gitOrThrow(["config", "user.email", `session-${id}@lore.invalid`], { cwd: ws });
    const chown = await run("chown", ["-R", `${SANDBOX_UID}:${SANDBOX_UID}`, ws]);
    if (chown.code !== 0) this.log.warn(`chown of ${ws} failed: ${chown.stderr.trim()}`);
    return { baseCommit };
  }

  /**
   * Turn what a session left in its workspace into a commit by the person and land it on main.
   *
   * The sandbox owns the workspace, including its `.git`, so nothing in there is trusted: the
   * commit is built with the bare repository as git dir, the workspace only as work tree, and a
   * private index file. No hook, config or attribute from the workspace's `.git` is ever read.
   * Landing runs under the push lock: main is fast-forwarded when it has not moved, otherwise the
   * commit is merged with it in memory. A merge that conflicts leaves main alone and keeps the
   * commit on `unmerged/<session>`.
   */
  commitAndLand(req: LandingRequest): Promise<LandingResult> {
    return this.lock.run(async () => {
      const { slug } = req;
      const index = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lore-index-")), "index");
      const ident = { GIT_AUTHOR_NAME: req.email, GIT_AUTHOR_EMAIL: req.email, GIT_COMMITTER_NAME: req.email, GIT_COMMITTER_EMAIL: req.email };
      const tree = { GIT_INDEX_FILE: index, GIT_WORK_TREE: req.workspace, ...ident };
      try {
        const g = (args: string[], env: NodeJS.ProcessEnv = tree) => this.gitDir(slug, args, env);
        const need = async (args: string[], env?: NodeJS.ProcessEnv) => {
          const r = await g(args, env);
          if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim()}`);
          return r.stdout.trim();
        };
        this.assertSize(req.workspace);
        await need(["read-tree", req.baseCommit]);
        await need(["add", "-A", "--", "."]);
        await this.dropUnsafeEntries(g, need);
        const newTree = await need(["write-tree"]);
        const baseTree = await need(["rev-parse", `${req.baseCommit}^{tree}`]);
        if (newTree === baseTree) return { kind: "none" } as const;
        const commit = await need(["commit-tree", newTree, "-p", req.baseCommit, "-m", req.message]);

        const main = await this.refSha(slug, "refs/heads/main");
        const keep = async (reason: string) => {
          const branch = `unmerged/${req.sessionId}`;
          await need(["update-ref", `refs/heads/${branch}`, commit]);
          return { kind: "unmerged", sha: commit, branch, reason } as const;
        };
        // Files that still hold conflict markers main does not already hold are not landed: the work waits on its side branch, flagged.
        const marked = await this.newConflictMarkers(slug, newTree, main);
        if (marked.length) return keep(`its files still contain conflict markers (<<<<<<<): ${marked.slice(0, 5).join(", ")}${marked.length > 5 ? ", ..." : ""}`);
        try {
        if (!main || main === req.baseCommit) {
          await need(["update-ref", "refs/heads/main", commit, ...(main ? [main] : [])]);
          await this.afterLanding(slug);
          return { kind: "landed", sha: commit } as const;
        }
        const merged = await g(["merge-tree", "--write-tree", "--no-messages", main, commit]);
        if (merged.code === 0) {
          const mergeCommit = await need(["commit-tree", merged.stdout.trim().split("\n")[0], "-p", main, "-p", commit, "-m", `${req.message}\n\nMerged with main from session ${req.sessionId}.`]);
          await need(["update-ref", "refs/heads/main", mergeCommit, main]);
          await this.afterLanding(slug);
          return { kind: "landed", sha: mergeCommit } as const;
        }
        return await keep("it conflicts with changes made since it started");
        } catch (e) {
          // Landing failed after the commit was made: the work is safe in the repository on its side branch, flagged, never dropped.
          this.log.error(`landing ${req.sessionId} failed, keeping it on its side branch: ${e instanceof Error ? e.message : String(e)}`);
          return await keep(`landing failed (${e instanceof Error ? e.message.slice(0, 200) : String(e)})`);
        }
      } finally {
        fs.rmSync(path.dirname(index), { recursive: true, force: true });
      }
    });
  }

  // ---- reading: what the web UI shows. Every path is literal (no pathspec magic) and every revision a hex sha or main. ----

  private readonly literal = { GIT_LITERAL_PATHSPECS: "1" };
  private safePath(p: string): string {
    const clean = p.replace(/^\/+|\/+$/g, "");
    if (clean.includes("\0") || clean.split("/").some((seg) => seg === ".." || seg === ".git")) throw new Error("invalid path");
    return clean;
  }
  private safeRev(rev: string | undefined): string {
    if (!rev || rev === "main") return "refs/heads/main";
    if (!/^[0-9a-f]{7,40}$/.test(rev)) throw new Error("invalid revision");
    return rev;
  }

  /** The files and folders directly inside `dir` at `rev`, folders first, each with when it last changed and who changed it. */
  async listTree(slug: string, dir: string, rev?: string): Promise<TreeEntry[] | null> {
    const base = this.safeRev(rev); const d = this.safePath(dir);
    const r = await this.gitDir(slug, ["ls-tree", "-z", "--long", base, ...(d ? [`${d}/`] : [])], this.literal);
    if (r.code !== 0) return null;
    const entries = r.stdout.split("\0").filter(Boolean).map((l) => {
      const m = /^(\d+) (blob|tree|commit) ([0-9a-f]+)\s+(-|\d+)\t(.*)$/.exec(l)!;
      const full = m[5];
      return { name: full.slice(d ? d.length + 1 : 0), path: full, type: m[2] === "tree" ? "dir" as const : "file" as const, size: m[4] === "-" ? null : Number(m[4]) };
    });
    if (d && !entries.length) return null; // git has no empty folders: nothing there means no such folder
    const withLast = await mapLimit(entries, 8, async (e) => {
      const l = await this.gitDir(slug, ["log", "-1", "--format=%aI%x00%ae", base, "--", e.path], this.literal);
      const [at, by] = l.stdout.trim().split("\0");
      return { ...e, last_changed: at || null, changed_by: by || null };
    });
    return withLast.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, "en") : a.type === "dir" ? -1 : 1));
  }

  /** A file's content at `rev`: text (up to 2 MB), or a note that it is binary or large. */
  async readFile(slug: string, file: string, rev?: string): Promise<FileContent | null> {
    const base = this.safeRev(rev); const f = this.safePath(file);
    if (!f) return null;
    const size = await this.gitDir(slug, ["cat-file", "-s", `${base}:${f}`], this.literal);
    if (size.code !== 0) return null;
    const bytes = Number(size.stdout.trim());
    if (bytes > 2 * 1024 * 1024) return { path: f, size: bytes, text: null, binary: false, too_large: true };
    const blob = await new Promise<Buffer | null>((resolve) => {
      execFile("git", ["-c", "safe.directory=*", "--git-dir", this.dir(slug), "cat-file", "blob", `${base}:${f}`], { encoding: "buffer", maxBuffer: 3 * 1024 * 1024, env: { ...process.env, ...this.literal } }, (err, out) => resolve(err ? null : out));
    });
    if (!blob) return null;
    if (blob.includes(0)) return { path: f, size: bytes, text: null, binary: true, too_large: false };
    return { path: f, size: bytes, text: blob.toString("utf8"), binary: false, too_large: false };
  }

  /** The commits that touched a path, newest first. */
  async history(slug: string, file: string, limit = 100): Promise<CommitInfo[]> {
    const f = this.safePath(file);
    const r = await this.gitDir(slug, ["log", `-${limit}`, "--format=%H%x00%aI%x00%ae%x00%s%x00%b%x1e", "refs/heads/main", "--", ...(f ? [f] : [])], this.literal);
    if (r.code !== 0) return [];
    return r.stdout.split("\x1e").map((x) => x.replace(/^\n/, "")).filter((x) => x.trim()).map((rec) => {
      const [sha, at, by, subject, body] = rec.split("\0");
      return { sha, at, by, subject, session: /^Lore-Session: (\w+)$/m.exec(body ?? "")?.[1] ?? null };
    });
  }

  /** What one commit changed in one file, as git's unified diff. */
  async fileDiff(slug: string, sha: string, file: string): Promise<string | null> {
    const rev = this.safeRev(sha); const f = this.safePath(file);
    const r = await this.gitDir(slug, ["show", "--format=", "-m", "--first-parent", "-p", "--no-color", rev, "--", f], this.literal);
    return r.code === 0 ? r.stdout : null;
  }

  /** Paths in `tree` with more conflict-marker lines than the same path has on main (a document about merging may legitimately hold some). */
  private async newConflictMarkers(slug: string, tree: string, main: string | null): Promise<string[]> {
    // A conflict block is all three marker lines, in order, at the start of lines; a lone "<<<<<<<" in prose is not one.
    const block = /^<<<<<<< .*\n(?:[\s\S]*?\n)?=======\n(?:[\s\S]*?\n)?>>>>>>> /gm;
    const count = async (rev: string) => {
      const r = await this.gitDir(slug, ["grep", "-l", "-I", "-e", "^<<<<<<< ", rev]);
      const out = new Map<string, number>();
      for (const line of r.stdout.split("\n").filter(Boolean)) {
        const file = line.slice(line.indexOf(":") + 1);
        const blob = await this.gitDir(slug, ["cat-file", "blob", `${rev}:${file}`]);
        const n = (blob.stdout.match(block) ?? []).length;
        if (n) out.set(file, n);
      }
      return out;
    };
    const now = await count(tree);
    if (!now.size) return [];
    const before = main ? await count(main) : new Map<string, number>();
    return [...now].filter(([file, n]) => n > (before.get(file) ?? 0)).map(([file]) => file);
  }

  /** The sandbox chooses what is in its workspace: refuse a commit past the limit rather than fill the disk with a huge file. */
  private assertSize(dir: string) {
    const limit = this.config.env.LORE_MAX_COMMIT_MB * 1024 * 1024;
    let total = 0;
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name === ".git") continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full); else if (e.isFile()) { total += fs.lstatSync(full).size; if (total > limit) throw new Error(`the session's files are larger than the limit of ${this.config.env.LORE_MAX_COMMIT_MB} MB (LORE_MAX_COMMIT_MB)`); }
      }
    };
    walk(dir);
  }

  /**
   * Nothing the sandbox put in the index may point outside the knowledge base: a nested repository (a gitlink, which would record
   * the head of whatever repository the path names) and a symbolic link that is absolute or climbs out are left out of the commit.
   */
  private async dropUnsafeEntries(g: (args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>, need: (args: string[]) => Promise<string>) {
    const listing = await need(["ls-files", "-s", "-z"]);
    for (const entry of listing.split("\0").filter(Boolean)) {
      const m = /^(\d+) ([0-9a-f]+) (\d)\t(.*)$/s.exec(entry);
      if (!m) continue;
      const [, mode, sha, , file] = m;
      let drop = mode === "160000";
      if (mode === "120000") {
        const target = (await g(["cat-file", "blob", sha])).stdout;
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
        // No link may name a place by climbing (a chain of links that each look harmless can end outside the tree): a link to a sibling file needs neither.
        drop = path.posix.isAbsolute(target) || target.includes("\0") || target.split("/").includes("..") || resolved.startsWith("..");
      }
      if (drop) await need(["update-index", "--force-remove", "--", file]);
    }
  }

  /** A fixed side branch is deleted once its work is on main. */
  async deleteBranch(slug: string, branch: string): Promise<void> {
    await this.gitDir(slug, ["update-ref", "-d", `refs/heads/${branch}`]);
  }

  async afterLanding(slug: string): Promise<void> {
    try { await this.refreshMainCheckout(slug); }
    catch (e) { this.log.error(`could not refresh the checkout of '${slug}': ${String(e)}`); }
  }

  deleteWorkspace(id: string): void {
    fs.rmSync(this.config.workspacePath(id), { recursive: true, force: true });
  }
}
