/** Subject: restoring an archive someone else may have written (backups/README.md; review finding 6). Tier: isolated (tar and git, no Docker). */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { restoreArchive } from "./archive";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lore-hostile-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** An archive with the right shape, then spoiled the way the test says. */
function archive(name: string, build: (stage: string) => void): string {
  const stage = path.join(tmp, `stage-${name}`); fs.mkdirSync(path.join(stage, "kb"), { recursive: true });
  fs.writeFileSync(path.join(stage, "lore.db"), "x");
  build(stage);
  const out = path.join(tmp, `${name}.tar.gz`);
  execFileSync("tar", ["-czf", out, "-C", stage, "."]);
  return out;
}
const manifest = (slugs: string[]) => JSON.stringify({ format: 1, created_at: "2026-01-01", lore_version: "t", knowledge_bases: slugs.map((slug) => ({ slug, main: null })) });

describe("restoring a hostile archive", () => {
  const victim = path.join(tmp, "victim.git"); const data = () => { const d = fs.mkdtempSync(path.join(tmp, "data-")); return d; };
  before(() => fs.mkdirSync(victim));

  it("refuses a knowledge base slug that climbs out of the data directory, and deletes nothing", async () => {
    const a = archive("slug", (s) => fs.writeFileSync(path.join(s, "manifest.json"), manifest(["../../victim"])));
    const d = path.join(tmp, "data-slug"); fs.mkdirSync(path.join(d, "kb"), { recursive: true });
    fs.mkdirSync(path.join(d, "kb", "..", "..", "victim.git"), { recursive: true });
    await assert.rejects(restoreArchive({ archive: a, dataDir: data() }), /not a valid slug/);
    assert.ok(fs.existsSync(victim), "the folder the slug pointed at is still there");
    assert.equal(fs.existsSync(path.join(d, "lore.db")), false);
  });

  it("refuses an archive holding a symbolic link or a path outside itself", async () => {
    const link = archive("link", (s) => { fs.writeFileSync(path.join(s, "manifest.json"), manifest([])); fs.symlinkSync("/etc", path.join(s, "kb", "etc")); });
    await assert.rejects(restoreArchive({ archive: link, dataDir: data() }), /neither a file nor a folder/);
    const lnkdb = archive("lnkdb", (s) => { fs.writeFileSync(path.join(s, "manifest.json"), manifest([])); fs.rmSync(path.join(s, "lore.db")); fs.symlinkSync("/etc/passwd", path.join(s, "lore.db")); });
    await assert.rejects(restoreArchive({ archive: lnkdb, dataDir: data() }), /neither a file nor a folder/);
  });

  it("still restores an honest archive's shape check (a valid slug with its bundle) up to the bundle itself", async () => {
    const a = archive("honest", (s) => fs.writeFileSync(path.join(s, "manifest.json"), manifest(["ok-name"])));
    await assert.rejects(restoreArchive({ archive: a, dataDir: data() }), /ENOENT|bundle/); // no bundle in this fake: it got past the checks
  });
});
