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

  it("saves a value and removes it again (the secret's own test lives with the backup routes, which share those keys)", async () => {
    assert.equal((await root.call("PUT", "/admin/settings", { values: { "activity.retention_days": 400 } })).status, 200);
    const all = await root.call("GET", "/admin/settings");
    assert.equal(all.json.find((s: any) => s.key === "activity.retention_days").value, 400);
    assert.equal(all.json.find((s: any) => s.key === "backups.keep_days").value, 90);
    await root.call("PUT", "/admin/settings", { values: { "activity.retention_days": null } });
    assert.equal((await root.call("GET", "/admin/settings")).json.find((s: any) => s.key === "activity.retention_days").value, 365);
  });

  it("refuses a bad value and applies nothing", async () => {
    const r = await root.call("PUT", "/admin/settings", { values: { "activity.retention_days": 500, "backups.keep_days": -3 } });
    assert.equal(r.status, 400);
    assert.notEqual((await root.call("GET", "/admin/settings")).json.find((s: any) => s.key === "activity.retention_days").value, 500);
  });
});
