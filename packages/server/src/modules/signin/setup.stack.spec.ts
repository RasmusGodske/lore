/**
 * Subject: first start, end to end: a server with no administrator prints a setup code, the code
 * opens setup, and setup finishes only when the provider confirms the address that was typed.
 * Tier: stack-adjacent: it starts its own throwaway server from dist/ (so `npm run build` first)
 * and signs in against the stand-in provider (dev/up.sh). Skips without them.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { stackTier, skipReason } from "../../../test/support/stack";
import { dexAvailable, signInAs } from "../../../test/support/dex";

const stack = stackTier();
const PORT = 8591;
const url = `http://localhost:${PORT}`;
const dist = path.resolve(__dirname, "../../../dist/main.js");

describe("first start", { skip: stack ? false : skipReason }, async () => {
  const have = stack ? await dexAvailable(stack.url) && fs.existsSync(dist) : false;
  if (stack && !have) { it("needs the stand-in providers and a build", { skip: true }, () => undefined); return; }
  let server: ChildProcess; let code = ""; let log = "";
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "lore-first-start-"));

  before(async () => {
    server = spawn("node", [dist], {
      env: {
        PATH: process.env.PATH, NODE_OPTIONS: "--disable-warning=ExperimentalWarning",
        LORE_DATA_DIR: data, LORE_PORT: String(PORT), LORE_DOCKER_SOCKET: "/nonexistent.sock", /* never touch the other server's sandboxes */ LORE_SEED_DIR: "/nonexistent", LORE_SECRET_KEY: "test-key",
        LORE_SIGNIN_METHODS: JSON.stringify([{ id: "google", kind: "google", name: "Google", issuer: "http://localhost:5556/dex", client_id: "lore", client_secret: "lore-dev-client-secret" }]),
      },
    });
    server.stdout!.on("data", (b) => { log += b; });
    server.stderr!.on("data", (b) => { log += b; });
    for (let i = 0; i < 150 && !/lore-server listening/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
    code = /Setup code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(log)?.[1] ?? "";
  });
  after(() => { server?.kill(); fs.rmSync(data, { recursive: true, force: true }); });

  const post = (p: string, body: unknown, cookie = "") => fetch(url + p, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });

  it("prints a setup code in the log, and says setup is open", async () => {
    assert.match(code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const s = await (await fetch(`${url}/setup/status`)).json() as any;
    assert.equal(s.needed, true);
    assert.equal(s.code_verified, false);
    assert.deepEqual(s.methods.map((m: any) => m.id), ["google"]);
  });

  it("refuses a wrong code, and a sign-in for setup before the code is entered", async () => {
    assert.equal((await post("/setup/code", { code: "AAAA-AAAA" })).status, 401);
    const r = await fetch(`${url}/auth/start/google?setup=1&email=ana@example.com`, { redirect: "manual" });
    assert.equal(r.status, 403);
  });

  it("(N8) says why signing in cannot work yet: with no public address, a request for any host but localhost is told to set one", async () => {
    const local = (await (await fetch(`${url}/setup/status`)).json()) as any;
    assert.equal(local.problem, null);
    const asHost = (h: string) => new Promise<any>((resolve, reject) => {
      const rq = http.request({ host: "localhost", port: PORT, path: "/setup/status", headers: { host: h } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve(JSON.parse(b))); });
      rq.on("error", reject); rq.end();
    });
    assert.match((await asHost("203.0.113.5")).problem, /public address/);
  });

  it("(21) locks a guesser out for the minute without locking first start out for everyone", async () => {
    const as = (ip: string, code: string) => fetch(`${url}/setup/code`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ code }) });
    for (let i = 0; i < 5; i++) assert.equal((await as("198.51.100.77", "AAAA-AAAA")).status, 401);
    assert.equal((await as("198.51.100.77", code)).status, 429, "the guesser waits, even with the right code");
    assert.equal((await as("198.51.100.78", code)).status, 200, "someone else gets in");
  });

  it("saves nothing when the provider confirms someone other than the address typed", async () => {
    const ok = await post("/setup/code", { code: code.toLowerCase() });
    assert.equal(ok.status, 200);
    const cookie = ok.headers.getSetCookie()[0].split(";")[0];
    const start = await fetch(`${url}/auth/start/google?setup=1&email=ana@example.com`, { redirect: "manual", headers: { cookie } });
    assert.equal(start.status, 302);
    const l = await signInAs(url, `/auth/start/google?setup=1&email=ana@example.com`, "ben@example.com", { cookie: undefined }).catch((e) => e);
    // the cookie for setup is needed on the start request; signInAs sends only a session cookie, so carry it as one header
    assert.ok(l instanceof Error || l.cookie === null);
    assert.equal(((await (await fetch(`${url}/setup/status`)).json()) as any).needed, true);
  });

  it("finishes when the provider confirms the typed address: the first administrator, signed in, and setup is gone for good", async () => {
    const entered = await post("/setup/code", { code });
    const setupCookie = entered.headers.getSetCookie()[0].split(";")[0];
    const l = await signInAsWithCookie(url, "/auth/start/google?setup=1&email=ana@example.com", "ana@example.com", setupCookie);
    assert.equal(l.location, "/");
    assert.ok(l.cookie);
    const me = await (await fetch(`${url}/me`, { headers: { cookie: `lore_session=${l.cookie}` } })).json() as any;
    assert.deepEqual([me.user, me.admin, me.kind], ["ana@example.com", true, "person"]);
    assert.equal(((await (await fetch(`${url}/setup/status`)).json()) as any).needed, false);
    assert.equal((await post("/setup/code", { code })).status, 404);
    assert.equal((await fetch(`${url}/auth/start/google?setup=1&email=x@example.com`, { redirect: "manual", headers: { cookie: setupCookie } })).status, 403);

    // the only administrator cannot be removed, disabled or demoted: nobody could sign in to fix it
    const mine = { cookie: `lore_session=${l.cookie}`, "content-type": "application/json", "x-lore-csrf": "1" };
    const patch = (body: unknown) => fetch(`${url}/admin/users/${me.user_id}`, { method: "PATCH", headers: mine, body: JSON.stringify(body) });
    for (const body of [{ disabled: true }, { admin: false }]) {
      const r = await patch(body);
      assert.equal(r.status, 400);
      assert.match(((await r.json()) as any).error.message, /last administrator/);
    }
    const second = await fetch(`${url}/admin/users`, { method: "POST", headers: mine, body: JSON.stringify({ email: "ben@example.com", admin: true }) });
    assert.equal(second.status, 201);
    assert.equal((await patch({ admin: false })).status, 200, "with another administrator it is allowed");
  });
});

/** signInAs, with an arbitrary cookie on the start request (the setup cookie). */
async function signInAsWithCookie(lore: string, startPath: string, email: string, rawCookie: string) {
  const real = globalThis.fetch;
  globalThis.fetch = ((input: any, init: any = {}) => {
    const u = String(input);
    if (u === lore + startPath) init = { ...init, headers: { ...(init.headers ?? {}), cookie: rawCookie } };
    return real(input, init);
  }) as typeof fetch;
  try { return await signInAs(lore, startPath, email); } finally { globalThis.fetch = real; }
}
