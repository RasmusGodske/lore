/**
 * Subject: the promises in settings/README.md. Tier: isolated (a temp data directory).
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "lore-settings-"));
process.env.LORE_DATA_DIR = data;

const says = (re: RegExp) => (e: any) => re.test(JSON.stringify(e.getResponse?.() ?? String(e)));

describe("settings", async () => {
  const { ConfigService } = await import("../config/config.service");
  const { DatabaseService } = await import("../database/database.service");
  const { SettingsService } = await import("./settings.service");
  const { SecretBox } = await import("./secret-box");
  const db = new DatabaseService(new ConfigService());
  db.onModuleInit();
  const make = () => new SettingsService(db, new ConfigService());
  after(() => fs.rmSync(data, { recursive: true, force: true }));
  beforeEach(() => { db.conn.exec("DELETE FROM settings"); delete process.env.LORE_BACKUPS_BUCKET; delete process.env.LORE_BACKUPS_SECRET_ACCESS_KEY; });

  it("falls back from the environment to what was saved to the default", () => {
    const s = make();
    assert.equal(s.view("backups.keep_days").source, "default");
    assert.equal(s.get("backups.keep_days"), 90);
    s.set({ "backups.keep_days": 30 });
    assert.equal(s.view("backups.keep_days").source, "database");
    assert.equal(s.get("backups.keep_days"), 30);
    s.set({ "backups.keep_days": null });
    assert.equal(s.get("backups.keep_days"), 90);
  });

  it("lets the environment win, locks the key, and names the variable when a save is refused", () => {
    const s = make();
    s.set({ "backups.bucket": "from-ui" });
    process.env.LORE_BACKUPS_BUCKET = "from-env";
    assert.equal(s.get("backups.bucket"), "from-env");
    const v = s.view("backups.bucket");
    assert.deepEqual([v.locked, v.source, v.env_name], [true, "env", "LORE_BACKUPS_BUCKET"]);
    assert.throws(() => s.set({ "backups.bucket": "x" }), says(/LORE_BACKUPS_BUCKET/));
  });

  it("never returns a secret, stores it encrypted, and lets it be replaced", () => {
    const s = make();
    s.set({ "backups.secret_access_key": "s3cr3t-value" });
    const v = s.view("backups.secret_access_key");
    assert.equal(v.value, null);
    assert.equal(v.secret_set, true);
    assert.ok(!JSON.stringify(s.all()).includes("s3cr3t-value"));
    const raw = (db.conn.prepare("SELECT value FROM settings WHERE key = 'backups.secret_access_key'").get() as { value: string }).value;
    assert.ok(!raw.includes("s3cr3t-value"));
    assert.equal(s.get("backups.secret_access_key"), "s3cr3t-value");
    s.set({ "backups.secret_access_key": "replacement" });
    assert.equal(s.get("backups.secret_access_key"), "replacement");
  });

  it("marks a secret that this server's key cannot open as needing re-entry, and carries on", () => {
    const s = make();
    s.set({ "backups.secret_access_key": "abc", "backups.bucket": "b" });
    fs.writeFileSync(path.join(data, "secret.key"), "a different key");
    const restored = make();
    const v = restored.view("backups.secret_access_key");
    assert.deepEqual([v.secret_set, v.needs_reentry], [false, true]);
    assert.equal(restored.get("backups.secret_access_key"), undefined);
    assert.equal(restored.get("backups.bucket"), "b");
    restored.set({ "backups.secret_access_key": "again" });
    assert.equal(restored.view("backups.secret_access_key").needs_reentry, false);
  });

  it("saves all or nothing and validates", () => {
    const s = make();
    assert.throws(() => s.set({ "backups.bucket": "ok", "backups.keep_days": 0 }), says(/keep_days/));
    assert.equal(s.view("backups.bucket").source, "unset");
    assert.throws(() => s.set({ "nonsense.key": 1 }), says(/unknown setting/));
    assert.throws(() => s.set({ "signing_in.allowed_domains": ["not a domain"] }));
    s.set({ "signing_in.allowed_domains": ["Example.com", "acme.io"] });
    assert.deepEqual(s.get("signing_in.allowed_domains"), ["example.com", "acme.io"]);
  });

  it("opens only what its own key sealed", () => {
    const a = new SecretBox(data, "key-one"); const b = new SecretBox(data, "key-two");
    assert.equal(a.open(a.seal("x")), "x");
    assert.equal(b.open(a.seal("x")), null);
  });
});
