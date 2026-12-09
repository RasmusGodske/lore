/**
 * Subject: the backup routes of a running server against the stand-in S3 server: set up in Settings, test,
 * back up, list, status. Tier: stack + stand-ins.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { stackTier, skipReason, Api, freshUser } from "../../../test/support/stack";

const stack = stackTier();

describe("backup routes", { skip: stack ? false : skipReason }, async () => {
  const s3 = "http://s3:8000"; // as the server reaches it on the development network
  const have = stack ? await fetch("http://localhost:8000").then(() => true, () => false) : false;
  if (stack && !have) { it("needs the stand-in S3 server", { skip: true }, () => undefined); return; }
  const root = new Api(stack!.url, stack!.adminToken);
  const unset = { "backups.endpoint": null, "backups.region": null, "backups.bucket": null, "backups.access_key_id": null, "backups.secret_access_key": null, "backups.prefix": null };
  before(async () => {
    const r = await root.call("PUT", "/admin/settings", { values: { "backups.endpoint": s3, "backups.region": "us-east-1", "backups.bucket": "locked", "backups.access_key_id": "devaccess", "backups.secret_access_key": "devsecretkey1", "backups.prefix": "routes-test/" } });
    assert.equal(r.status, 200, r.text);
  });
  after(async () => { await root.call("PUT", "/admin/settings", { values: unset }); });

  it("is for administrators only", async () => {
    const person = (await freshUser(stack!)).api;
    for (const [m, p] of [["GET", "/admin/backups"], ["POST", "/admin/backups/test"], ["POST", "/admin/backups/run"], ["GET", "/admin/backups/list"]]) assert.equal((await person.call(m, p)).status, 403, p);
  });

  it("keeps the secret key out of every response, and still lets it be replaced", async () => {
    const all = await root.call("GET", "/admin/settings");
    assert.ok(!all.text.includes("devsecretkey1"));
    const secret = all.json.find((s: any) => s.key === "backups.secret_access_key");
    assert.deepEqual([secret.value, secret.secret_set], [null, true]);
    const saved = await root.call("PUT", "/admin/settings", { values: { "backups.secret_access_key": "devsecretkey1" } });
    assert.ok(!saved.text.includes("devsecretkey1"));
  });

  it("tests the connection and reports the object lock it reads", async () => {
    const r = await root.call("POST", "/admin/backups/test");
    assert.equal(r.json.ok, true, r.text);
    assert.equal(r.json.lock.enabled, true);
    assert.equal(r.json.lock.mode, "COMPLIANCE");
    assert.ok(!r.text.includes("devsecretkey1"));
  });

  it("takes a backup, lists it, and shows it as the last backup", async () => {
    const run = await root.call("POST", "/admin/backups/run");
    assert.equal(run.status, 200, run.text);
    assert.match(run.json.key, /^routes-test\/lore-backup-/);
    const listed = await root.call("GET", "/admin/backups/list");
    assert.ok(Array.isArray(listed.json) && listed.json.some((o: any) => o.key === run.json.key), listed.text.slice(0, 300));
    const st = await root.call("GET", "/admin/backups");
    assert.equal(st.json.last_backup.key, run.json.key);
    assert.equal(st.json.configured, true);
    assert.equal(st.json.last_failure, null);
  });

  it("says plainly when the keys are wrong, and records the failed backup", async () => {
    await root.call("PUT", "/admin/settings", { values: { "backups.secret_access_key": "wrong-wrong-wrong" } });
    const t = await root.call("POST", "/admin/backups/test");
    assert.equal(t.json.ok, false);
    assert.equal((await root.call("POST", "/admin/backups/run")).status >= 400, true);
    assert.ok((await root.call("GET", "/admin/backups")).json.last_failure);
    await root.call("PUT", "/admin/settings", { values: { "backups.secret_access_key": "devsecretkey1" } });
  });
});
