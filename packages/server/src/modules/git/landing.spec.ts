/**
 * Subject: commitAndLand, the promise in git/README.md: a session's files become one commit by the
 * person, main only moves by fast-forward or a clean merge, and nothing in a workspace's .git is
 * trusted. Tier: isolated (real git in a temp directory, no Docker).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "lore-landing-"));
process.env.LORE_DATA_DIR = data;
process.env.LORE_SEED_DIR = path.join(data, "no-seed");
process.env.LORE_MAX_COMMIT_MB = "2";

const run = (args: string[], cwd?: string) => execFileSync("git", ["-c", "safe.directory=*", ...args], { cwd, encoding: "utf8" }).trim();

describe("commitAndLand", async () => {
  const { ConfigService } = await import("../config/config.service");
  const { GitRepoService } = await import("./git-repo.service");
  const { PushLockService } = await import("./push-lock.service");
  const config = new ConfigService();
  const repos = new GitRepoService(config, new PushLockService());
  const bare = config.repoPath("kb");
  const main = () => run(["--git-dir", bare, "rev-parse", "main"]);
  const show = (rev: string, file: string) => run(["--git-dir", bare, "show", `${rev}:${file}`]);

  before(async () => { await repos.ensureRepo("kb"); });
  after(() => fs.rmSync(data, { recursive: true, force: true }));

  const open = async (id: string) => { const { baseCommit } = await repos.prepareWorkspace("kb", id); return { id, baseCommit, workspace: config.workspacePath(id) }; };
  const land = (s: { id: string; baseCommit: string; workspace: string }, email = "ana@example.com") =>
    repos.commitAndLand({ slug: "kb", sessionId: s.id, workspace: s.workspace, baseCommit: s.baseCommit, email, message: `purpose ${s.id}` });

  it("commits nothing when nothing changed", async () => {
    const s = await open("s1");
    assert.deepEqual(await land(s), { kind: "none" });
  });

  it("fast-forwards main with one commit authored and committed by the person's email", async () => {
    const s = await open("s2");
    fs.writeFileSync(path.join(s.workspace, "a.md"), "A\n");
    const r = await land(s);
    assert.equal(r.kind, "landed");
    assert.equal(main(), (r as { sha: string }).sha);
    assert.equal(run(["--git-dir", bare, "log", "-1", "--format=%an|%ae|%cn|%ce|%s", "main"]), "ana@example.com|ana@example.com|ana@example.com|ana@example.com|purpose s2");
    assert.equal(fs.readFileSync(path.join(config.mainCheckoutPath("kb"), "a.md"), "utf8"), "A\n");
  });

  it("merges non-overlapping work with the main that moved on", async () => {
    const a = await open("s3"); const b = await open("s4");
    fs.writeFileSync(path.join(a.workspace, "b.md"), "B\n");
    fs.writeFileSync(path.join(b.workspace, "c.md"), "C\n");
    assert.equal((await land(a)).kind, "landed");
    assert.equal((await land(b, "ben@example.com")).kind, "landed");
    assert.equal(show("main", "b.md"), "B");
    assert.equal(show("main", "c.md"), "C");
  });

  it("keeps an overlapping commit on unmerged/<session> and leaves main alone", async () => {
    const a = await open("s5"); const b = await open("s6");
    fs.writeFileSync(path.join(a.workspace, "same.md"), "one\n");
    fs.writeFileSync(path.join(b.workspace, "same.md"), "two\n");
    assert.equal((await land(a)).kind, "landed");
    const before = main();
    const r = await land(b);
    assert.equal(r.kind, "unmerged");
    assert.equal(main(), before);
    assert.equal(show("unmerged/s6", "same.md"), "two");
  });

  it("ignores hooks, config and a replaced .git in the workspace", async () => {
    const s = await open("s7");
    const marker = path.join(data, "pwned");
    fs.writeFileSync(path.join(s.workspace, ".git", "hooks", "pre-commit"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
    fs.appendFileSync(path.join(s.workspace, ".git", "config"), `[core]\n\tfsmonitor = touch ${marker}\n`);
    fs.writeFileSync(path.join(s.workspace, "hostile.md"), "x\n");
    assert.equal((await land(s)).kind, "landed");
    assert.equal(fs.existsSync(marker), false);
    assert.equal(show("main", "hostile.md"), "x");
    assert.throws(() => show("main", ".git/config"));
  });

  it("(8) leaves a nested repository and a symbolic link that escapes out of the commit, and keeps a harmless relative link", async () => {
    const s = await open("s9");
    fs.mkdirSync(path.join(s.workspace, "probe"));
    fs.writeFileSync(path.join(s.workspace, "probe", ".git"), `gitdir: ${bare}\n`);
    fs.symlinkSync("/etc/passwd", path.join(s.workspace, "abs-link.md"));
    fs.symlinkSync("../../outside", path.join(s.workspace, "up-link.md"));
    fs.writeFileSync(path.join(s.workspace, "real.md"), "real\n");
    fs.symlinkSync("real.md", path.join(s.workspace, "ok-link.md"));
    // (N3) a chain of links that each look harmless: d/up -> .. and chain.md -> d/up/..
    fs.mkdirSync(path.join(s.workspace, "d")); fs.symlinkSync("..", path.join(s.workspace, "d", "up")); fs.symlinkSync("d/up/..", path.join(s.workspace, "chain.md"));
    assert.equal((await land(s)).kind, "landed");
    const files = run(["--git-dir", bare, "ls-tree", "-r", "main"]).split("\n").map((l) => l.split("\t")[1]);
    assert.ok(files.includes("real.md") && files.includes("ok-link.md"));
    for (const bad of ["probe", "abs-link.md", "up-link.md", "chain.md", "d/up"]) assert.ok(!files.includes(bad), bad);
    assert.ok(!run(["--git-dir", bare, "ls-tree", "-r", "main"]).includes("160000"), "no gitlink");
  });

  it("(N2) does not land files that still hold conflict markers main does not hold: they wait on a side branch with the reason", async () => {
    const s = await open("s11");
    fs.writeFileSync(path.join(s.workspace, "half-resolved.md"), "<<<<<<< a\none\n=======\ntwo\n>>>>>>> b\n");
    const before = main();
    const r = await land(s);
    assert.equal(r.kind, "unmerged");
    assert.match((r as { reason?: string }).reason ?? "", /conflict markers/);
    assert.equal(main(), before);
    assert.equal(show("unmerged/s11", "half-resolved.md").includes("<<<<<<<"), true);
  });

  it("(N2) lands a document that merely mentions the marker, as one about merging might (only a whole conflict block counts)", async () => {
    const a = await open("s12");
    fs.writeFileSync(path.join(a.workspace, "about-merging.md"), "Look for a line starting with <<<<<<< in the file.\n<<<<<<< like this, but never closed\n");
    assert.equal((await land(a)).kind, "landed");
    const b = await open("s13");
    fs.appendFileSync(path.join(b.workspace, "about-merging.md"), "more words\n");
    assert.equal((await land(b)).kind, "landed");
  });

  it("(N8) keeps the work on its side branch when landing itself fails", async () => {
    const s = await open("s14");
    fs.writeFileSync(path.join(s.workspace, "kept.md"), "kept\n");
    const failing = new GitRepoService(config, { run: async (fn: () => Promise<unknown>) => fn() } as never);
    const real = (failing as unknown as { gitDir: (s: string, a: string[], e?: object) => Promise<{ code: number; stdout: string; stderr: string }> }).gitDir.bind(failing);
    (failing as unknown as { gitDir: unknown }).gitDir = async (slug: string, args: string[], env?: object) => (args[0] === "update-ref" && args[1] === "refs/heads/main" ? { code: 1, stdout: "", stderr: "disk full" } : real(slug, args, env));
    const r = await failing.commitAndLand({ slug: "kb", sessionId: s.id, workspace: s.workspace, baseCommit: s.baseCommit, email: "ana@example.com", message: "m" });
    assert.equal(r.kind, "unmerged");
    assert.match((r as { reason?: string }).reason ?? "", /landing failed/);
    assert.equal(show("unmerged/s14", "kept.md"), "kept");
  });

  it("(16) refuses to commit more than the limit, and leaves main alone", async () => {
    const s = await open("s10");
    fs.writeFileSync(path.join(s.workspace, "huge.bin"), Buffer.alloc(3 * 1024 * 1024));
    const before = main();
    await assert.rejects(land(s), /larger than the limit/);
    assert.equal(main(), before);
  });

  it("records a deletion", async () => {
    const s = await open("s8");
    fs.rmSync(path.join(s.workspace, "a.md"));
    assert.equal((await land(s)).kind, "landed");
    assert.throws(() => show("main", "a.md"));
  });
});
