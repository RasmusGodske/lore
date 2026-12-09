/** Subject: whose word about a client's address is believed, and identity binding (review findings 9, 11). Tier: isolated. */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import http from "node:http";
import { trustProxySetting } from "../../web-app";
import { clientIp } from "../auth/decorators";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lore-trust-"));
process.env.LORE_DATA_DIR = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const ask = (app: express.Express, xff: string) => new Promise<string>((resolve) => {
  const srv = app.listen(0, "127.0.0.1", () => {
    const port = (srv.address() as { port: number }).port;
    http.get({ host: "127.0.0.1", port, headers: { "x-forwarded-for": xff } }, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => { srv.close(); resolve(b); }); });
  });
});

describe("the client address (9)", () => {
  it("reads the setting: private addresses by default, none for nobody, otherwise what is written", () => {
    assert.equal(trustProxySetting(undefined), "loopback, linklocal, uniquelocal");
    assert.equal(trustProxySetting("none"), false);
    assert.equal(trustProxySetting("10.1.2.3, 192.0.2.0/24"), "10.1.2.3, 192.0.2.0/24");
  });
  it("is the connecting peer when nobody is trusted, whatever X-Forwarded-For says", async () => {
    const app = express(); app.set("trust proxy", trustProxySetting("none")); app.get("/", (req, res) => { res.send(clientIp(req)); });
    assert.match(await ask(app, "203.0.113.99"), /127\.0\.0\.1/);
  });
  it("is what a trusted proxy says it saw, and a forged first hop does not count", async () => {
    const app = express(); app.set("trust proxy", trustProxySetting(undefined)); app.get("/", (req, res) => { res.send(clientIp(req)); });
    assert.equal(await ask(app, "198.51.100.7"), "198.51.100.7");
    assert.equal(await ask(app, "203.0.113.99, 198.51.100.7"), "198.51.100.7", "the rightmost hop we did not put there ourselves");
  });
});

describe("identity binding (11)", async () => {
  const { ConfigService } = await import("../config/config.service");
  const { DatabaseService } = await import("../database/database.service");
  const { SettingsService } = await import("../settings/settings.service");
  const { UsersService } = await import("../auth/users.service");
  const config = new ConfigService(); const db = new DatabaseService(config); db.onModuleInit();
  const methods = new UsersService(db); void SettingsService;
  before(() => { db.conn.prepare("INSERT INTO users (id, name, is_admin, created_at, email) VALUES ('u1','ana@example.com',0,'2026-01-01','ana@example.com')").run(); });

  it("remembers the provider's own id at the first sign-in and refuses another for the same address", () => {
    assert.equal(methods.bindIdentity("u1", "https://idp.example.com", "sub-1"), true);
    assert.equal(methods.bindIdentity("u1", "https://idp.example.com", "sub-1"), true);
    assert.equal(methods.bindIdentity("u1", "https://idp.example.com", "sub-2"), false, "the address now belongs to someone else at the provider");
    assert.equal(methods.bindIdentity("u1", "https://other-idp.example.com", "sub-9"), true, "another provider is a separate identity");
    methods.forgetIdentities("u1");
    assert.equal(methods.bindIdentity("u1", "https://idp.example.com", "sub-2"), true, "an administrator can clear it");
  });
});

describe("the public address and cookies (10, 23)", async () => {
  const { SigninService } = await import("./signin.service");
  const { sessionCookieName, readSessionCookie } = await import("../auth/decorators");
  const svc = (publicUrl?: string) => new SigninService({} as never, {} as never, {} as never, {} as never, { get: () => publicUrl } as never);
  const req = (hostname: string, protocol = "http") => ({ protocol, host: hostname, hostname });

  it("(10) answers a loopback host when no public address is set, and nothing else", () => {
    assert.equal(svc().baseUrl(req("localhost")), "http://localhost");
    assert.throws(() => svc().baseUrl(req("evil.example")), (e: any) => /public address/.test(JSON.stringify(e.getResponse())));
    assert.throws(() => svc().baseUrl(req("203.0.113.5")));
  });
  it("(23) takes the address from the setting, and refuses plain http for anything but localhost", () => {
    assert.equal(svc("https://lore.example.com/").baseUrl(req("whatever")), "https://lore.example.com");
    assert.equal(svc("https://lore.example.com").isSecure(req("x")), true);
    assert.equal(svc("http://localhost:8480").isSecure(req("x")), false);
    assert.throws(() => svc("http://lore.example.com").baseUrl(req("x")), (e: any) => /https/.test(JSON.stringify(e.getResponse())));
  });
  it("(23) names the session cookie with the __Host- prefix over https, and reads either name", () => {
    assert.equal(sessionCookieName(true), "__Host-lore_session");
    assert.equal(sessionCookieName(false), "lore_session");
    assert.equal(readSessionCookie("a=1; __Host-lore_session=abc; b=2", true), "abc");
    assert.equal(readSessionCookie("lore_session=xyz"), "xyz");
    assert.equal(readSessionCookie("__Host-lore_session=abc; lore_session=planted", true), "abc");
    assert.equal(readSessionCookie("lore_session=planted", true), undefined, "(N7) over https a plain cookie a sibling site planted is not read");
    assert.equal(readSessionCookie("__Host-lore_session=abc", false), undefined);
    assert.equal(readSessionCookie("x_lore_session=nope"), undefined);
  });
});

describe("what a flood cannot grow without end (20)", async () => {
  const { PendingRequests } = await import("../oauth/pending-requests");
  it("keeps at most five thousand waiting consent requests, dropping the oldest", () => {
    const p = new PendingRequests();
    const first = p.add({ clientId: "c", redirectUri: "http://localhost/cb", challenge: "x", state: null, userId: "u" });
    for (let i = 0; i < 5100; i++) p.add({ clientId: "c", redirectUri: "http://localhost/cb", challenge: "x", state: null, userId: "u" });
    assert.equal(p.get(first.id), undefined, "the oldest is gone");
    assert.equal((p as unknown as { map: Map<string, unknown> }).map.size, 5000);
  });
});

describe("apps that registered and were never approved (7, 20)", async () => {
  const { ConfigService } = await import("../config/config.service");
  const { DatabaseService } = await import("../database/database.service");
  const { AppsService } = await import("../auth/apps.service");
  const config = new ConfigService(); const db = new DatabaseService(config); db.onModuleInit();
  const apps = new AppsService(db);
  it("forgets them after a day and keeps the ones someone approved", () => {
    const unused = apps.registerClient("Nobody approved me", ["http://localhost/cb"]);
    const used = apps.registerClient("Approved", ["http://localhost/cb"]);
    db.conn.prepare("INSERT INTO users (id, name, is_admin, created_at, email) VALUES ('u9','u9@example.com',0,'2026-01-01','u9@example.com')").run();
    apps.grantFor("u9", used.id);
    assert.equal(apps.purgeUnusedClients(), 0, "not yet: they are fresh");
    const old = new Date(Date.now() - 2 * 86_400_000).toISOString();
    db.conn.prepare("UPDATE oauth_clients SET created_at = ?").run(old);
    assert.equal(apps.purgeUnusedClients(), 1);
    assert.equal(apps.client(unused.id), undefined);
    assert.ok(apps.client(used.id));
  });
});
