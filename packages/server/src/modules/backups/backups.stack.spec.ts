/**
 * Subject: backups as backups/README.md promises, against the stand-in S3 server (dev/up.sh), with and without object
 * lock, and a restore from what was uploaded. Tier: stack-adjacent (needs the stand-ins; no lore server).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stackTier, skipReason } from "../../../test/support/stack";

const S3 = process.env.LORE_TEST_S3_URL ?? "http://localhost:8000";
const stack = stackTier();

const data = fs.mkdtempSync(path.join(os.tmpdir(), "lore-backup-test-"));
const env: Record<string, string> = {
  LORE_DATA_DIR: data, LORE_SEED_DIR: path.join(data, "no-seed"), LORE_SECRET_KEY: "key-one",
  LORE_BACKUPS_ENDPOINT: S3, LORE_BACKUPS_REGION: "us-east-1", LORE_BACKUPS_ACCESS_KEY_ID: "devaccess", LORE_BACKUPS_BUCKET: "plain",
};
Object.assign(process.env, env);
const g = (args: string[], cwd?: string) => execFileSync("git", ["-c", "safe.directory=*", ...args], { cwd, encoding: "utf8" }).trim();

describe("backups", { skip: stack ? false : skipReason }, async () => {
  if (!(await fetch(S3).then(() => true, () => false))) { it("needs the stand-in S3 server (dev/up.sh)", { skip: true }, () => undefined); return; }
  const { ConfigService } = await import("../config/config.service");
  const { DatabaseService } = await import("../database/database.service");
  const { SettingsService } = await import("../settings/settings.service");
  const { ActivityService } = await import("../activity/activity.service");
  const { GitRepoService } = await import("../git/git-repo.service");
  const { PushLockService } = await import("../git/push-lock.service");
  const { KnowledgeBasesService } = await import("../knowledge/knowledge-bases.service");
  const { BackupsService } = await import("./backups.service");
  const { restoreArchive } = await import("./archive");
  const { clientFor, getToFile } = await import("./s3");

  const config = new ConfigService();
  const db = new DatabaseService(config); db.onModuleInit();
  const settings = new SettingsService(db, config);
  const activity = new ActivityService(db);
  const repos = new GitRepoService(config, new PushLockService());
  const kbs = new KnowledgeBasesService(db, repos);
  const backups = new BackupsService(settings, activity, db, kbs, config, { addInterval() {} } as never);
  const useBucket = (b: string) => { process.env.LORE_BACKUPS_BUCKET = b; };
  let sidebranch = "";

  before(async () => {
    const kb = await kbs.create({ name: "Customers", description: "Who they are" });
    // some history, a second branch, and a person with a grant and a saved secret
    const ws = path.join(data, "w"); g(["clone", "-q", config.repoPath(kb.slug), ws]);
    fs.writeFileSync(path.join(ws, "acme.md"), "---\ntitle: Acme\ntype: Customer\n---\n"); g(["add", "-A"], ws);
    g(["-c", "user.name=a", "-c", "user.email=ana@example.com", "commit", "-qm", "Acme"], ws); g(["push", "-q", "origin", "HEAD:main"], ws);
    g(["push", "-q", "origin", "HEAD:refs/heads/unmerged/abc123"], ws); sidebranch = "unmerged/abc123";
    db.conn.prepare("INSERT INTO users (id, name, is_admin, created_at, email) VALUES ('u1', 'ana@example.com', 1, '2026-01-01', 'ana@example.com')").run();
    db.conn.prepare("INSERT INTO grants (user_id, kb_id, level) VALUES ('u1', ?, 'write')").run(kb.id);
    settings.set({ "backups.prefix": "test-run/", "backups.keep_days": 90 });
    settings.set({ "backups.secret_access_key": "devsecretkey1" }); // saved sealed in the database, not in the environment
  });
  after(() => { db.onModuleDestroy(); fs.rmSync(data, { recursive: true, force: true }); });

  it("tests the connection: writes, reads and removes a small file in an ordinary bucket, and says the lock is off", async () => {
    useBucket("plain");
    const r = await backups.testConnection();
    assert.equal(r.ok, true, r.message);
    assert.match(r.message, /removed/);
    const lock = r.lock as { enabled: boolean; warning: string | null };
    assert.equal(lock.enabled, false);
    assert.match(lock.warning ?? "", /anyone with the bucket's keys can delete/);
  });

  it("reads a compliance lock on the locked bucket, never sets one, and and the test works", async () => {
    useBucket("locked");
    const r = await backups.testConnection();
    assert.equal(r.ok, true, r.message);
    const lock = r.lock as { enabled: boolean; mode: string; warning: string | null };
    assert.deepEqual([lock.enabled, lock.mode, lock.warning], [true, "COMPLIANCE", null]);
  });

  it("reports a bucket that does not exist, or wrong keys, as a failed test with the reason", async () => {
    useBucket("no-such-bucket");
    const r = await backups.testConnection();
    assert.equal(r.ok, false);
    assert.ok(r.message.length > 0);
  });

  it("(19) does not upload a backup when the bucket's lock cannot be read, and records the failure", async () => {
    useBucket("no-such-bucket");
    await assert.rejects(backups.runNow(), /could not read the bucket's object lock, so nothing was uploaded/);
    assert.ok((await backups.status()).last_failure);
    useBucket("plain");
  });

  it("takes a backup into a locked bucket with a retention, and lock-protected backups cannot be pruned", async () => {
    useBucket("locked");
    const b = await backups.runNow();
    assert.match(b.key, /^test-run\/lore-backup-.*\.tar\.gz$/);
    const listed = await backups.list();
    assert.ok(listed.some((o) => o.key === b.key));
    // everything is "older than zero days": the lock must refuse, and that is not an error
    const s = backups.s3()!;
    const r = await backups.prune(s, 0);
    assert.equal(r.removed, 0);
    assert.ok(r.kept_by_lock >= 1);
    assert.ok((await backups.list()).some((o) => o.key === b.key), "the backup is still there");
    const st = await backups.status();
    assert.equal(st.last_backup?.key, b.key);
  });

  it("prunes old backups from an ordinary bucket", async () => {
    useBucket("plain");
    const b = await backups.runNow();
    const r = await backups.prune(backups.s3()!, 0);
    assert.ok(r.removed >= 1 && r.kept_by_lock === 0);
    assert.equal((await backups.list()).some((o) => o.key === b.key), false);
  });

  it("restores a backup into an empty directory: history, branches, people, grants, settings; secrets need re-entering without the key", async () => {
    useBucket("locked");
    const newest = (await backups.list())[0];
    const archive = path.join(os.tmpdir(), `restore-${Date.now()}.tar.gz`);
    await getToFile(clientFor(backups.s3()!), "locked", newest.key, archive);
    const target = fs.mkdtempSync(path.join(os.tmpdir(), "lore-restored-"));
    try {
      const m = await restoreArchive({ archive, dataDir: target });
      assert.equal(m.knowledge_bases[0].slug, "customers");
      assert.equal(g(["--git-dir", path.join(target, "kb", "customers.git"), "rev-parse", "main"]), g(["--git-dir", config.repoPath("customers"), "rev-parse", "main"]));
      assert.equal(g(["--git-dir", path.join(target, "kb", "customers.git"), "show", "main:acme.md"]).includes("Acme"), true);
      assert.equal(g(["--git-dir", path.join(target, "kb", "customers.git"), "rev-parse", "--verify", sidebranch]).length, 40, "side branches come back too");
      // a second restore into the same place is refused without --force
      await assert.rejects(restoreArchive({ archive, dataDir: target }), /already holds a lore database/);

      // open the restored database as a fresh server would: with a different key, the saved secret needs re-entering
      process.env.LORE_DATA_DIR = target; process.env.LORE_SECRET_KEY = "a-different-key";
      const c2 = new ConfigService(); const db2 = new DatabaseService(c2); db2.onModuleInit();
      try {
        assert.equal((db2.conn.prepare("SELECT COUNT(*) AS n FROM grants").get() as { n: number }).n, 1);
        assert.equal((db2.conn.prepare("SELECT email FROM users WHERE id = 'u1'").get() as { email: string }).email, "ana@example.com");
        const s2 = new SettingsService(db2, c2);
        assert.equal(s2.view("backups.prefix").value, "test-run/");
        const secret = s2.view("backups.secret_access_key");
        assert.deepEqual([secret.secret_set, secret.needs_reentry], [false, true]);
      } finally { db2.onModuleDestroy(); process.env.LORE_DATA_DIR = data; process.env.LORE_SECRET_KEY = "key-one"; }
      assert.equal(fs.existsSync(path.join(target, "secret.key")), false, "the key file was not in the archive, so none is restored");
    } finally { fs.rmSync(target, { recursive: true, force: true }); fs.rmSync(archive, { force: true }); }
  });
});
