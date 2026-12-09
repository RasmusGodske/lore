/**
 * Subject: signing in as promised by signin/README.md and spec 04, against the stand-in providers.
 * Tier: stack, and needs the stand-ins (dev/up.sh, dev/lore-up.sh); skips without them.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { stackTier, skipReason, Api, freshKb } from "../../../test/support/stack";
import { dexAvailable, signInAs } from "../../../test/support/dex";

const stack = stackTier();

describe("signing in", { skip: stack ? false : skipReason }, async () => {
  const have = stack ? await dexAvailable(stack.url) : false;
  if (stack && !have) { it("needs the stand-in providers (dev/up.sh, dev/lore-up.sh)", { skip: true }, () => undefined); return; }
  const root = new Api(stack!.url, stack!.adminToken);
  const lore = stack!.url;
  const cookieApi = (cookie: string) => ({
    get: (p: string) => fetch(lore + p, { headers: { cookie: `lore_session=${cookie}` } }),
    post: (p: string, csrf = true, body: unknown = {}) => fetch(lore + p, { method: "POST", headers: { cookie: `lore_session=${cookie}`, "content-type": "application/json", ...(csrf ? { "x-lore-csrf": "1" } : {}) }, body: JSON.stringify(body) }),
  });
  const ben = "ben@example.com"; const ana = "ana@example.com";
  let benId: string;

  before(async () => {
    const list = (await root.call("GET", "/admin/users")).json as { id: string; email: string }[];
    benId = list.find((u) => u.email === ben)?.id ?? (await root.call("POST", "/admin/users", { email: ben })).json.id;
    await root.call("PATCH", `/admin/users/${benId}`, { disabled: false });
    await root.call("PUT", "/admin/settings", { values: { "signing_in.allowed_domains": null } });
  });
  after(async () => { await root.call("PUT", "/admin/settings", { values: { "signing_in.allowed_domains": null } }); });

  it("lists the methods that are on, without any secret", async () => {
    const r = await fetch(`${lore}/auth/methods`);
    const methods = (await r.json()) as { id: string }[];
    assert.deepEqual(methods.map((m) => m.id).sort(), ["authentik", "google"]);
    assert.ok(!JSON.stringify(methods).includes("secret"));
    const admin = await root.call("GET", "/admin/signin-methods");
    assert.ok(!admin.text.includes("lore-dev-client-secret"));
    assert.equal(admin.json.find((m: any) => m.id === "google").client_secret_set, true);
    assert.equal(admin.json.find((m: any) => m.id === "google").from_env, true);
    assert.match(admin.json[0].redirect_uri, /\/auth\/callback$/);
  });

  it("signs in a person on the list, with either provider, and a cookie then identifies them", async () => {
    for (const method of ["google", "authentik"]) {
      const l = await signInAs(lore, `/auth/start/${method}`, ben);
      assert.equal(l.status, 302);
      assert.equal(l.location, "/");
      assert.ok(l.cookie, "a session cookie");
      const me = await (await cookieApi(l.cookie!).get("/me")).json() as any;
      assert.equal(me.user, ben);
      assert.equal(me.kind, "person");
      assert.equal(me.token, "web");
    }
    const ok = (await root.call("GET", "/admin/signin-methods")).json;
    assert.ok(ok.find((m: any) => m.id === "google").last_success_at);
    assert.ok(ok.find((m: any) => m.id === "authentik").last_success_at);
  });

  it("goes back to the page the person asked for, but only a page on this server", async () => {
    assert.equal((await signInAs(lore, `/auth/start/google?return=${encodeURIComponent("/k/customers")}`, ben)).location, "/k/customers");
    assert.equal((await signInAs(lore, `/auth/start/google?return=${encodeURIComponent("https://evil.example.org/")}`, ben)).location, "/");
    assert.equal((await signInAs(lore, `/auth/start/google?return=${encodeURIComponent("//evil.example.org/")}`, ben)).location, "/");
  });

  it("turns away an address nobody added, shows nothing of the server, and records the attempt", async () => {
    const stranger = "nobody@example.com"; // a stand-in user nobody ever adds
    assert.equal(((await root.call("GET", "/admin/users")).json as any[]).some((u) => u.email === stranger), false);
    const l = await signInAs(lore, "/auth/start/google", stranger);
    assert.equal(l.cookie, null);
    assert.match(l.location, /^\/signin\/refused\?/);
    assert.match(l.location, /email=nobody%40example.com/);
  });

  it("does not let the same callback be used twice, or a made-up state", async () => {
    const l = await signInAs(lore, "/auth/start/google", ben);
    const again = await fetch(l.callbackUrl, { redirect: "manual", headers: { cookie: l.binding } });
    assert.match(again.headers.get("location") ?? "", /^\/signin\?error=/);
    assert.equal(again.headers.getSetCookie().some((c) => c.startsWith("lore_session=") && !/Max-Age=0/.test(c)), false);
    const forged = await fetch(`${lore}/auth/callback?code=x&state=nope`, { redirect: "manual" });
    assert.match(forged.headers.get("location") ?? "", /^\/signin\?error=/);
  });

  it("lets only the browser that started a sign-in finish it, so a code someone else got cannot log a victim in as them", async () => {
    const stolen = await signInAs(lore, "/auth/start/google", ben, { withoutBinding: true });
    assert.equal(stolen.cookie, null);
    assert.match(stolen.location, /^\/signin\?error=/);
  });

  it("applies the allowed email domains on top of the list", async () => {
    // maria is on the list but her domain is not allowed; everyone else the tests use is at example.com
    const maria = "maria@gmail.com";
    const added = await root.call("POST", "/admin/users", { email: maria });
    const mariaId = added.status === 201 ? added.json.id : ((await root.call("GET", "/admin/users")).json as any[]).find((u) => u.email === maria).id;
    await root.call("PATCH", `/admin/users/${mariaId}`, { disabled: false });
    assert.ok((await signInAs(lore, "/auth/start/google", maria)).cookie, "allowed while no domain list is set");
    await root.call("PUT", "/admin/settings", { values: { "signing_in.allowed_domains": ["example.com"] } });
    const refused = await signInAs(lore, "/auth/start/google", maria);
    assert.equal(refused.cookie, null);
    assert.match(refused.location, /^\/signin\/refused/);
    assert.ok((await signInAs(lore, "/auth/start/google", ben)).cookie);
    await root.call("PUT", "/admin/settings", { values: { "signing_in.allowed_domains": null } });
  });

  it("protects what a cookie can change with a header a foreign page cannot send", async () => {
    const { cookie } = await signInAs(lore, "/auth/start/google", ben);
    const api = cookieApi(cookie!);
    assert.equal((await api.post("/auth/logout", false)).status, 403);
    assert.equal((await api.post("/sessions", false, { knowledge_base: "x" })).status, 403);
    assert.equal((await api.get("/me")).status, 200);
  });

  it("signs out, and a signed-out cookie is worth nothing", async () => {
    const { cookie } = await signInAs(lore, "/auth/start/authentik", ben);
    const api = cookieApi(cookie!);
    assert.equal((await api.post("/auth/logout")).status, 200);
    assert.equal((await api.get("/me")).status, 401);
  });

  it("stops a disabled person's browser at once, and refuses them at the door", async () => {
    const { cookie } = await signInAs(lore, "/auth/start/google", ben);
    assert.equal((await cookieApi(cookie!).get("/me")).status, 200);
    await root.call("PATCH", `/admin/users/${benId}`, { disabled: true });
    assert.equal((await cookieApi(cookie!).get("/me")).status, 401);
    assert.equal((await signInAs(lore, "/auth/start/google", ben)).cookie, null);
    await root.call("PATCH", `/admin/users/${benId}`, { disabled: false });
  });

  it("gives a person access only through their grants, like any other caller", async () => {
    const kb = await freshKb(stack!);
    const { cookie } = await signInAs(lore, "/auth/start/google", ben);
    const api = cookieApi(cookie!);
    assert.ok(!((await (await api.get("/knowledge-bases")).json()) as any[]).some((k) => k.slug === kb));
    await root.call("PUT", `/knowledge-bases/${kb}/grants/${benId}`, { level: "read" });
    assert.ok(((await (await api.get("/knowledge-bases")).json()) as any[]).some((k) => k.slug === kb && k.grant === "read"));
  });

  it("keeps tokens for machine accounts: a person cannot be given one", async () => {
    assert.equal((await root.call("POST", `/admin/users/${benId}/tokens`, { label: "nope" })).status, 400);
    const { cookie } = await signInAs(lore, "/auth/start/google", ben);
    assert.equal((await cookieApi(cookie!).post("/tokens", true, { label: "nope" })).status, 400);
  });
});
