/**
 * Subject: the server facing the internet. An app's token reaches only what its tools need; rate limits and lock-outs on every door where
 * something can be guessed; CSRF on every request that changes anything; nobody reaches anything without access.
 * Tier: stack + stand-ins (it signs in for real). Limits are scaled on the test stack (LORE_RATE_LIMIT_SCALE, 10 in dev/lore.override.yml):
 * the tests allow for it with LORE_TEST_RATE_SCALE (default 10), and use their own client addresses, which the server believes
 * because the test's peer is a private address (a proxy it trusts), so one test's lock-out never touches another's.
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { stackTier, skipReason, Api, freshUser, freshKb, fakeIp } from "../../../test/support/stack";
import { dexAvailable, signInAs } from "../../../test/support/dex";
import { connectApp } from "../../../test/support/oauth";

const stack = stackTier();
const SCALE = Number(process.env.LORE_TEST_RATE_SCALE ?? 10);

describe("exposure", { skip: stack ? false : skipReason }, async () => {
  const have = stack ? await dexAvailable(stack.url) : false;
  if (stack && !have) { it("needs the stand-in providers", { skip: true }, () => undefined); return; }
  const lore = stack!.url;
  const root = new Api(stack!.url, stack!.adminToken);
  let adminId: string; let cookie: string;

  before(async () => {
    const list = (await root.call("GET", "/admin/users")).json as any[];
    adminId = list.find((u) => u.email === "admin@example.com")?.id ?? (await root.call("POST", "/admin/users", { email: "admin@example.com", admin: true })).json.id;
    await root.call("PATCH", `/admin/users/${adminId}`, { admin: true, disabled: false });
    cookie = (await signInAs(lore, "/auth/start/google", "admin@example.com")).cookie!;
  });

  const raw = (path: string, init: RequestInit & { ip?: string; headers?: Record<string, string> } = {}) =>
    fetch(lore + path, { ...init, redirect: "manual", headers: { "x-forwarded-for": init.ip ?? fakeIp(), ...(init.headers ?? {}) } });

  describe("an app connected as a person", () => {
    it("(1) never has administrator powers and reaches only what its tools need, even for an administrator", async () => {
      const app = await connectApp(lore, cookie, "Some assistant");
      const call = (method: string, path: string, body?: unknown) => raw(path, { method, headers: { authorization: `Bearer ${app.accessToken}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
      for (const [m, p, b] of [
        ["GET", "/admin/users"], ["POST", "/admin/users/machines", { name: "stolen-bot" }], ["GET", "/admin/settings"], ["PUT", "/admin/settings", { values: {} }],
        ["GET", "/admin/signin-methods"], ["POST", "/admin/gateways", { name: "x", issuer: "https://x.example.com", audience: "a" }], ["GET", "/admin/activity"],
        ["GET", "/admin/backups"], ["POST", "/knowledge-bases", { name: "Mine" }], ["GET", "/me/apps"], ["POST", "/tokens", { label: "t" }], ["GET", "/tokens"],
        ["DELETE", "/me/apps/anything"], ["GET", "/oauth/requests/x"], ["POST", "/oauth/requests/x/decision", { allow: true }],
      ] as [string, string, unknown?][]) {
        assert.equal((await call(m, p, b)).status, 403, `${m} ${p}`);
      }
      assert.equal(((await root.call("GET", "/admin/users")).json as any[]).some((u) => u.name === "stolen-bot"), false);
      // what its tools need still works
      for (const p of ["/me", "/knowledge-bases", "/sessions"]) assert.equal((await call("GET", p)).status, 200, p);
      const me = (await (await call("GET", "/me")).json()) as any;
      assert.equal(me.admin, false, "an app is never an administrator");
      // and the administrator's own browser still is
      assert.equal((await raw("/admin/users", { headers: { cookie: `lore_session=${cookie}` } })).status, 200);
    });

    it("(18) an app, a machine token or a gateway cannot approve a connection: only the person's own browser", async () => {
      const app = await connectApp(lore, cookie, "Approver");
      const m = await freshUser(stack!);
      for (const token of [app.accessToken, m.api.token]) {
        const r = await raw(`/oauth/requests/${app.request}/decision`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ allow: true }) });
        assert.equal(r.status, 403);
      }
    });

    it("(13) a refresh token spent twice at once does not kill a legitimate client; spent later, it is theft", async () => {
      const app = await connectApp(lore, cookie, "Fan-out client");
      const body = { grant_type: "refresh_token", refresh_token: app.refreshToken, client_id: app.clientId };
      const [a, b] = await Promise.all([app.token(body), app.token(body)]);
      assert.deepEqual([a.status, b.status], [200, 200], "two refreshes at once both get a pair");
      await new Promise((r) => setTimeout(r, 11_000));
      assert.equal((await app.token(body)).status, 400, "the same spent token a while later: theft");
      const fresh = ((await a.json()) as any).refresh_token;
      assert.equal((await app.token({ ...body, refresh_token: fresh })).status, 400, "and the whole connection is revoked");
    });
  });

  describe("registering apps", () => {
    it("(7) shows who registered themselves on the consent screen, with the whole address; says nothing was verified", async () => {
      const app = await connectApp(lore, cookie, "Claude");
      const reg = await fetch(`${lore}/oauth/register`, { method: "POST", headers: { "x-forwarded-for": fakeIp(), "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: ["https://attacker.example.net/steal/code"] }) });
      assert.equal(reg.status, 201);
      const c = (await reg.json()) as { client_id: string };
      const url = `${lore}/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: "https://attacker.example.net/steal/code", code_challenge: "x".repeat(43), code_challenge_method: "S256" })}`;
      const a = await fetch(url, { redirect: "manual", headers: { cookie: `lore_session=${cookie}`, "x-forwarded-for": fakeIp() } });
      const id = new URL(a.headers.get("location")!, lore).searchParams.get("request")!;
      const info = (await (await fetch(`${lore}/oauth/requests/${id}`, { headers: { cookie: `lore_session=${cookie}` } })).json()) as any;
      assert.equal(info.verified, false);
      assert.equal(info.redirect_uri, "https://attacker.example.net/steal/code");
      assert.ok(Date.now() - Date.parse(info.registered_at) < 120_000);
      void app;
    });

    it("(7) is rate limited per address, and can be turned off", async () => {
      const ip = fakeIp();
      const register = () => fetch(`${lore}/oauth/register`, { method: "POST", headers: { "x-forwarded-for": ip, "content-type": "application/json" }, body: JSON.stringify({ client_name: "Flood", redirect_uris: ["http://localhost:1/cb"] }) });
      let last = 201; let n = 0;
      while (last === 201 && n < 10 * SCALE + 5) { last = (await register()).status; n++; }
      assert.equal(last, 429, `a 429 within ${10 * SCALE + 5} registrations`);
      assert.ok(n > 10 * SCALE, "the limit is not lower than documented");
      await root.call("PUT", "/admin/settings", { values: { "oauth.registration_enabled": false } });
      try {
        const off = await fetch(`${lore}/oauth/register`, { method: "POST", headers: { "x-forwarded-for": fakeIp(), "content-type": "application/json" }, body: JSON.stringify({ client_name: "Late", redirect_uris: ["http://localhost:1/cb"] }) });
        assert.equal(off.status, 403);
      } finally { await root.call("PUT", "/admin/settings", { values: { "oauth.registration_enabled": null } }); }
    });
  });

  describe("brute force", () => {
    it("(N4) slows a guesser after too many bad credentials, machine tokens included, but never refuses a valid credential, nor counts a request that offers none", async () => {
      const ip = fakeIp(); const real = await freshUser(stack!);
      let last = 401; let n = 0;
      while (last === 401 && n < 30 * SCALE + 5) { last = (await raw("/me", { ip, headers: { authorization: `Bearer lore_${"0".repeat(48)}` } })).status; n++; }
      assert.equal(last, 429, "a guesser is slowed down");
      assert.ok(n > 30 * SCALE, "not before the limit");
      assert.equal((await raw("/me", { ip, headers: { authorization: `Bearer ${real.api.token}` } })).status, 200, "a right token is never refused, whoever else is guessing from the address");
      assert.equal((await raw("/me", { ip, headers: { authorization: `Bearer lore_${"1".repeat(48)}` } })).status, 429, "while another wrong one still is");
      assert.equal((await raw("/me", { ip: fakeIp(), headers: { authorization: `Bearer lore_${"1".repeat(48)}` } })).status, 401, "another address is unaffected");
      const quiet = fakeIp(); let statuses = new Set<number>();
      for (let i = 0; i < 30 * SCALE + 20; i++) statuses.add((await raw("/me", { ip: quiet })).status);
      assert.deepEqual([...statuses], [401], "asking with no credentials at all is never counted as guessing");
    });

    it("limits sign-in attempts and the OAuth token endpoint per address", async () => {
      const ip = fakeIp(); let last = 302; let n = 0;
      while (last !== 429 && n < 30 * SCALE + 5) { last = (await raw("/auth/start/google", { ip })).status; n++; }
      assert.equal(last, 429); assert.ok(n > 30 * SCALE);
      const ip2 = fakeIp(); last = 400; n = 0;
      while (last !== 429 && n < 60 * SCALE + 5) { last = (await fetch(`${lore}/oauth/token`, { method: "POST", headers: { "x-forwarded-for": ip2, "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=refresh_token&refresh_token=nope" })).status; n++; }
      assert.equal(last, 429); assert.ok(n > 60 * SCALE);
    });
  });

  describe("CSRF and access, over every route", () => {
    let routes: { method: string; path: string; pub: boolean }[];
    before(async () => {
      const doc = (await (await fetch(`${lore}/docs/openapi.json`)).json()) as any;
      routes = Object.entries(doc.paths).flatMap(([path, ops]: [string, any]) => Object.keys(ops).filter((m) => ["get", "post", "put", "patch", "delete"].includes(m)).map((m) => ({ method: m.toUpperCase(), path, pub: !ops[m].security })));
    });
    const fill = (p: string) => p.replace(/\{[^}]+\}/g, "zzzzzz");

    it("every route that changes anything refuses a cookie without the CSRF header", async () => {
      const changing = routes.filter((r) => r.method !== "GET" && !r.pub);
      assert.ok(changing.length > 30, `found ${changing.length} state-changing routes`);
      for (const r of changing) {
        const res = await raw(fill(r.path), { method: r.method, headers: { cookie: `lore_session=${cookie}`, "content-type": "application/json" }, body: r.method === "DELETE" ? undefined : "{}" });
        assert.equal(res.status, 403, `${r.method} ${r.path} answered ${res.status} to a cookie without the header`);
        assert.match(await res.text(), /X-Lore-Csrf/);
      }
    });

    it("the public routes that change anything do not act on a cookie at all", async () => {
      for (const r of routes.filter((x) => x.method !== "GET" && x.pub)) {
        const res = await raw(fill(r.path), { method: r.method, headers: { cookie: `lore_session=${cookie}`, "content-type": "application/json" }, body: "{}" });
        assert.ok([200, 201, 400, 401, 403, 404, 429].includes(res.status));
        assert.equal(res.headers.getSetCookie().some((c) => /^lore_session=[^;]+/.test(c) && !/Max-Age=0/.test(c)), false, `${r.path} must not hand out a session`);
      }
      const logout = await raw("/auth/logout", { method: "POST", headers: { cookie: `lore_session=${cookie}` } });
      assert.equal(logout.status, 403, "signing out needs the header too");
    });

    it("nothing is reachable without credentials except the public routes", async () => {
      const publicOk = new Set(["/health", "/guide", "/guide/okf", "/auth/methods", "/auth/start/{id}", "/auth/callback", "/auth/logout", "/setup/status", "/setup/code"]);
      for (const r of routes) {
        const res = await raw(fill(r.path), { method: r.method, headers: { "content-type": "application/json" }, body: r.method === "GET" || r.method === "DELETE" ? undefined : "{}" });
        if (r.pub) { assert.ok(publicOk.has(r.path) || r.path.startsWith("/oauth/") || r.path.startsWith("/.well-known"), `${r.method} ${r.path} is public: is that meant?`); continue; }
        assert.equal(res.status, 401, `${r.method} ${r.path} answered ${res.status} without credentials`);
      }
    });

    it("a person with no grants gets 'not found' on every knowledge base route, and cannot see others' sessions", async () => {
      const kb = await freshKb(stack!);
      const writer = await freshUser(stack!, { grants: { [kb]: "write" } });
      const sid = await writer.api.createSession(kb, "private");
      const nobody = await freshUser(stack!);
      for (const r of routes.filter((x) => x.path.startsWith("/knowledge-bases/{slug}"))) {
        const path = r.path.replace("{slug}", kb).replace(/\{[^}]+\}/g, "zzzzzz") + (r.path.endsWith("/file") || r.path.endsWith("/diff") ? "?path=index.md&sha=abcdef1" : "");
        const res = await nobody.api.call(r.method, path, r.method === "GET" || r.method === "DELETE" ? undefined : {});
        assert.ok([404, 403].includes(res.status), `${r.method} ${r.path} let a stranger in (${res.status})`);
        if (r.method === "GET" && !r.path.endsWith("/grants")) assert.equal(res.status, 404, `${r.path}: a stranger is told the knowledge base does not exist`);
        if (res.status === 403) assert.match(JSON.stringify(res.json), /admin required/, "a 403 only ever says the route is for administrators, whatever the slug");
      }
      assert.equal((await nobody.api.call("POST", "/sessions", { knowledge_base: kb })).status, 404);
      for (const p of [`/sessions/${sid}`, `/sessions/${sid}/events`, `/sessions/${sid}/log`]) assert.equal((await nobody.api.call("GET", p)).status, 404, p);
      assert.equal((await nobody.api.exec(sid, "ls")).status, 404, "another person's session does not exist, for exec as for reading");
      assert.equal((await nobody.api.close(sid)).status, 404);
      assert.equal((await nobody.api.call("GET", "/admin/users")).status, 403);
    });
  });

  describe("the public address", () => {
    it("(10) is not taken from request headers: with no public address set, only a loopback host is answered", async () => {
      const get = (hostHeader: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
        const u = new URL(lore);
        const req = http.request({ host: u.hostname, port: u.port, path: "/.well-known/oauth-authorization-server", headers: { host: hostHeader } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b })); });
        req.on("error", reject); req.end();
      });
      const evil = await get("evil.example");
      assert.equal(evil.status, 400);
      assert.match(evil.body, /public address/);
      assert.ok(!evil.body.includes("https://evil.example"));
      const ok = await get(new URL(lore).host);
      assert.equal(ok.status, 200);
      assert.ok(!ok.body.includes("evil.example"));
    });
  });

  describe("the session cookie (N7)", () => {
    it("over https only the __Host- cookie counts: one a sibling subdomain planted is ignored", async () => {
      const plain = { cookie: `lore_session=${cookie}` };
      assert.equal((await raw("/me", { headers: plain })).status, 200, "over http the plain cookie is the one");
      assert.equal((await raw("/me", { headers: { ...plain, "x-forwarded-proto": "https" } })).status, 401, "behind https it is not read");
      assert.equal((await raw("/me", { headers: { cookie: `__Host-lore_session=${cookie}`, "x-forwarded-proto": "https" } })).status, 200);
    });
  });

  describe("caching and transport hardening (23)", () => {
    it("tells shared caches not to keep any response, API included, and sets HSTS when reached over https", async () => {
      for (const p of ["/me", "/knowledge-bases", "/health", "/auth/methods"]) {
        const r = await raw(p, { headers: { cookie: `lore_session=${cookie}` } });
        assert.equal(r.headers.get("cache-control"), "no-store", p);
      }
      const plain = await raw("/health");
      assert.equal(plain.headers.get("strict-transport-security"), null, "not over plain http");
      const behindTls = await raw("/health", { headers: { "x-forwarded-proto": "https" } });
      assert.match(behindTls.headers.get("strict-transport-security") ?? "", /max-age=\d+/);
    });
  });
});
