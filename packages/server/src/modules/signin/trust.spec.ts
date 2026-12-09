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
  const { MethodsService } = await import("./methods.service");
  const config = new ConfigService(); const db = new DatabaseService(config); db.onModuleInit();
  const methods = new MethodsService(db, new SettingsService(db, config));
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
