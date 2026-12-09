/**
 * Subject: the settings routes. Tier: stack (declared below).
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { stackTier, skipReason, freshUser, Api } from "../../../test/support/stack";

const stack = stackTier();

describe("settings routes", { skip: stack ? false : skipReason }, () => {
  let root: Api; let person: Api;
  before(async () => { root = new Api(stack!.url, stack!.adminToken); person = (await freshUser(stack!)).api; });

  it("is for administrators only", async () => {
    assert.equal((await person.call("GET", "/admin/settings")).status, 403);
    assert.equal((await person.call("PUT", "/admin/settings", { values: {} })).status, 403);
  });

  it("saves a value, keeps a secret out of every response, and removes a value again", async () => {
    const saved = await root.call("PUT", "/admin/settings", { values: { "backups.bucket": "my-bucket", "backups.secret_access_key": "never-shown-0123" } });
    assert.equal(saved.status, 200, saved.text);
    const all = await root.call("GET", "/admin/settings");
    assert.ok(!all.text.includes("never-shown-0123"));
    assert.ok(!saved.text.includes("never-shown-0123"));
    const get = (k: string) => all.json.find((s: any) => s.key === k);
    assert.equal(get("backups.bucket").value, "my-bucket");
    assert.equal(get("backups.secret_access_key").secret_set, true);
    assert.equal(get("backups.secret_access_key").value, null);
    assert.equal(get("backups.keep_days").value, 90);
    await root.call("PUT", "/admin/settings", { values: { "backups.bucket": null, "backups.secret_access_key": null } });
    assert.equal((await root.call("GET", "/admin/settings")).json.find((s: any) => s.key === "backups.secret_access_key").secret_set, false);
  });

  it("refuses a bad value and applies nothing", async () => {
    const r = await root.call("PUT", "/admin/settings", { values: { "backups.prefix": "x/", "backups.keep_days": -3 } });
    assert.equal(r.status, 400);
    assert.notEqual((await root.call("GET", "/admin/settings")).json.find((s: any) => s.key === "backups.prefix").value, "x/");
  });
});
