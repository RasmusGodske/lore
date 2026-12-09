/**
 * Subject: the activity log is kept for the retention setting and no longer (spec 04). Tier: isolated.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lore-retention-"));
process.env.LORE_DATA_DIR = dir;

describe("retention", async () => {
  const { ConfigService } = await import("../config/config.service");
  const { DatabaseService } = await import("../database/database.service");
  const { SettingsService } = await import("../settings/settings.service");
  const { AuditService } = await import("../audit/audit.service");
  const { ActivityService } = await import("../activity/activity.service");
  const { SessionsRepository } = await import("./sessions.repository");
  const { SessionsService } = await import("./sessions.service");
  const config = new ConfigService(); const db = new DatabaseService(config); db.onModuleInit();
  const settings = new SettingsService(db, config); const audit = new AuditService(db, config); const activity = new ActivityService(db);
  const repo = new SessionsRepository(db);
  const svc = new SessionsService(repo, config, {} as never, {} as never, audit, {} as never, {} as never, {} as never, settings, activity, { purgeUnusedClients: () => 0 } as never, {} as never);
  after(() => { db.onModuleDestroy(); fs.rmSync(dir, { recursive: true, force: true }); });

  const day = 86_400_000;
  const ago = (d: number) => new Date(Date.now() - d * day).toISOString();
  before(() => {
    db.conn.prepare("INSERT INTO users (id, name, is_admin, created_at) VALUES ('u', 'u', 0, ?)").run(ago(500));
    db.conn.prepare("INSERT INTO tokens (id, user_id, label, token_hash, created_at) VALUES ('t', 'u', 'l', 'h', ?)").run(ago(500));
    const s = db.conn.prepare("INSERT INTO sessions (id, state, branch, workspace, git_token_hash, user_id, token_id, created_at, last_activity_at, closed_at) VALUES (?, ?, 'b', 'w', ?, 'u', 't', ?, ?, ?)");
    s.run("old", "closed", "r1", ago(400), ago(400), ago(400));
    s.run("recent", "closed", "r2", ago(10), ago(10), ago(10));
    s.run("open", "active", "r3", ago(400), ago(400), null);
    const e = db.conn.prepare("INSERT INTO audit_events (session_id, ts, op) VALUES (?, ?, 'exec')");
    e.run("old", ago(400)); e.run("recent", ago(10)); e.run("open", ago(400));
    db.conn.prepare("INSERT INTO activity_events (ts, kind) VALUES (?, 'sign-in')").run(ago(400));
    db.conn.prepare("INSERT INTO activity_events (ts, kind) VALUES (?, 'sign-in')").run(ago(5));
  });

  it("removes ended sessions, their commands and old activity past the retention, and nothing else", () => {
    const r = svc.purgeOld();
    assert.deepEqual(r, { events: 1, sessions: 1, activity: 1 });
    const ids = (db.conn.prepare("SELECT id FROM sessions ORDER BY id").all() as { id: string }[]).map((x) => x.id);
    assert.deepEqual(ids, ["open", "recent"], "an open session is never purged, however old");
    assert.equal((db.conn.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as { n: number }).n, 2);
    assert.equal((db.conn.prepare("SELECT COUNT(*) AS n FROM activity_events").get() as { n: number }).n, 1);
  });

  it("(N8) never offers the workspace of a session whose commit failed for removal: the work in it is all that is left", () => {
    const ts = new Date(Date.now() - 3 * day).toISOString();
    db.conn.prepare("INSERT INTO sessions (id, state, branch, workspace, git_token_hash, user_id, token_id, created_at, last_activity_at, closed_at, changes) VALUES ('stuck','failed','b','w','r9','u','t',?,?,?, 'failed')").run(ts, ts, ts);
    db.conn.prepare("INSERT INTO sessions (id, state, branch, workspace, git_token_hash, user_id, token_id, created_at, last_activity_at, closed_at, changes) VALUES ('normal','closed','b','w','r10','u','t',?,?,?, 'committed')").run(ts, ts, ts);
    const ids = repo.endedBefore(new Date(Date.now() - day).toISOString()).map((r) => r.id);
    assert.ok(ids.includes("normal") && !ids.includes("stuck"));
  });

  it("follows the setting", () => {
    settings.set({ "activity.retention_days": 7 });
    assert.deepEqual(svc.purgeOld(), { events: 1, sessions: 1, activity: 0 });
  });
});
