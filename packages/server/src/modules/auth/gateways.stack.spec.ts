/**
 * Subject: a gateway that passes on each caller's own token, end to end: a real provider-issued
 * token through the development gateway proxy (dev/up.sh) to lore. Tier: stack + stand-ins.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { stackTier, skipReason, Api } from "../../../test/support/stack";
import { dexAvailable, idTokenFor } from "../../../test/support/dex";

const stack = stackTier();
const GATEWAY = process.env.LORE_TEST_GATEWAY_URL ?? "http://localhost:8490";

describe("gateways", { skip: stack ? false : skipReason }, async () => {
  const have = stack ? await dexAvailable(stack.url) && (await fetch(`${GATEWAY}/health`).then((r) => r.status === 200, () => false)) : false;
  if (stack && !have) { it("needs the stand-ins and the gateway proxy (dev/up.sh, dev/lore-up.sh)", { skip: true }, () => undefined); return; }
  const root = new Api(stack!.url, stack!.adminToken);
  const email = "chris@example.com";
  let gatewayId: string; let userId: string;

  before(async () => {
    const list = (await root.call("GET", "/admin/users")).json as any[];
    userId = list.find((u) => u.email === email)?.id ?? (await root.call("POST", "/admin/users", { email })).json.id;
    await root.call("PATCH", `/admin/users/${userId}`, { disabled: false });
    for (const g of (await root.call("GET", "/admin/gateways")).json as any[]) await root.call("DELETE", `/admin/gateways/${g.id}`);
    const made = await root.call("POST", "/admin/gateways", { name: "Company gateway", issuer: "http://localhost:5557/dex", internal_address: "http://dex-authentik:5556/dex", audience: "lore" });
    assert.equal(made.status, 201, made.text);
    gatewayId = made.json.id;
  });
  after(async () => { await root.call("DELETE", `/admin/gateways/${gatewayId}`); });

  const through = (token: string, path = "/me") => fetch(`${GATEWAY}${path}`, { headers: { authorization: `Bearer ${token}` } });

  it("checks an issuer by reading its discovery document and keys", async () => {
    const ok = await root.call("POST", "/admin/gateways/check", { issuer: "http://localhost:5557/dex", internal_address: "http://dex-authentik:5556/dex" });
    assert.equal(ok.json.ok, true, ok.text);
    assert.equal((await root.call("POST", "/admin/gateways/check", { issuer: "http://localhost:5557/nothing", internal_address: "http://dex-authentik:5556/nothing" })).json.ok, false);
  });

  it("accepts a person's own token passed on through the gateway, acting as them", async () => {
    const r = await through(await idTokenFor(email));
    const me = (await r.json()) as any;
    assert.equal(r.status, 200, JSON.stringify(me));
    assert.deepEqual([me.user, me.kind, me.token], [email, "person", "Company gateway"]);
  });

  it("works on the MCP endpoint too", async () => {
    const r = await fetch(`${GATEWAY}/mcp`, { method: "POST", headers: { authorization: `Bearer ${await idTokenFor(email)}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "lore_knowledge_bases", arguments: {} } }) });
    assert.equal(r.status, 200);
    assert.match(await r.text(), /knowledge|access/i);
  });

  it("refuses a token from a provider that is not a gateway, a token for another audience, and a person not on the list", async () => {
    assert.equal((await through(await idTokenFor(email, 5556))).status, 401); // the other provider: not a gateway here
    await root.call("PATCH", `/admin/gateways/${gatewayId}`, { audience: "someone-else" });
    assert.equal((await through(await idTokenFor(email))).status, 401);
    await root.call("PATCH", `/admin/gateways/${gatewayId}`, { audience: "lore" });
    const maria = "nobody@example.com"; // a real token from the right provider, for someone nobody added
    assert.equal((await through(await idTokenFor(maria))).status, 401);
  });

  it("applies the person's current state on every call", async () => {
    const token = await idTokenFor(email);
    assert.equal((await through(token)).status, 200);
    await root.call("PATCH", `/admin/users/${userId}`, { disabled: true });
    assert.equal((await through(token)).status, 401);
    await root.call("PATCH", `/admin/users/${userId}`, { disabled: false });
    assert.equal((await through(token)).status, 200);
    await root.call("PATCH", `/admin/gateways/${gatewayId}`, { enabled: false });
    assert.equal((await through(token)).status, 401);
    await root.call("PATCH", `/admin/gateways/${gatewayId}`, { enabled: true });
  });

  it("garbage and unsigned tokens are refused", async () => {
    assert.equal((await through("a.b.c")).status, 401);
    assert.equal((await through("not-a-token")).status, 401);
  });
});
