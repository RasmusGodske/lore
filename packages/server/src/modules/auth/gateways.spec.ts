/**
 * Subject: a gateway's token is checked by lore itself, as spec 04 promises: signature, issuer,
 * audience, expiry, then the email claim. Tier: isolated (a local issuer, real signatures).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lore-gw-"));
process.env.LORE_DATA_DIR = dir;

describe("gateways", async () => {
  const { ConfigService } = await import("../config/config.service");
  const { DatabaseService } = await import("../database/database.service");
  const { GatewaysService } = await import("./gateways.service");
  const db = new DatabaseService(new ConfigService()); db.onModuleInit();
  const gateways = new GatewaysService(db);

  let server: http.Server; let issuer = "";
  let good: CryptoKey; let other: CryptoKey; let jwk: JWK;

  before(async () => {
    const a = await generateKeyPair("RS256"); const b = await generateKeyPair("RS256");
    good = a.privateKey; other = b.privateKey;
    jwk = { ...(await exportJWK(a.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
    server = http.createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/.well-known/openid-configuration") res.end(JSON.stringify({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks` }));
      else if (req.url === "/jwks") res.end(JSON.stringify({ keys: [jwk] }));
      else { res.statusCode = 404; res.end("{}"); }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    issuer = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    gateways.create({ name: "Company gateway", issuer, audience: "lore-api" });
  });
  after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const token = (claims: Record<string, unknown>, key = good, opts: { iss?: string; aud?: string; exp?: string | number; kid?: string } = {}) =>
    new SignJWT({ email_verified: true, sub: "subject-1", ...claims }).setProtectedHeader({ alg: "RS256", kid: opts.kid ?? "k1" }).setIssuer(opts.iss ?? issuer).setAudience(opts.aud ?? "lore-api")
      .setIssuedAt().setExpirationTime(opts.exp ?? "5m").sign(key);

  it("accepts a token with the right signature, issuer and audience, and reads the email", async () => {
    const v = await gateways.verify(await token({ email: "Ben@Example.com" }));
    assert.equal(v.ok && v.email, "ben@example.com");
  });

  it("refuses a token signed by someone else's key, even with every claim right", async () => {
    assert.equal((await gateways.verify(await token({ email: "ben@example.com" }, other))).ok, false);
  });

  it("refuses the wrong audience, the wrong issuer and an expired token", async () => {
    assert.equal((await gateways.verify(await token({ email: "a@example.com" }, good, { aud: "someone-else" }))).ok, false);
    assert.equal((await gateways.verify(await token({ email: "a@example.com" }, good, { iss: "http://evil.example.org" }))).ok, false);
    assert.equal((await gateways.verify(await token({ email: "a@example.com" }, good, { exp: Math.floor(Date.now() / 1000) - 3600 }))).ok, false);
  });

  it("refuses an unsigned token, a mangled one, and one with no email", async () => {
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ iss: issuer, aud: "lore-api", email: "ben@example.com", exp: 9999999999 })).toString("base64url")}.`;
    assert.equal((await gateways.verify(none)).ok, false);
    assert.equal((await gateways.verify("a.b.c")).ok, false);
    assert.equal((await gateways.verify(await token({}))).ok, false);
    assert.equal((await gateways.verify(await token({ email: "ben@example.com", email_verified: false }))).ok, false);
  });

  it("reads the email from the claim the gateway names, and ignores a disabled gateway", async () => {
    const g = gateways.list()[0];
    gateways.update(g.id, { email_claim: "upn" });
    assert.equal((await gateways.verify(await token({ email: "x@example.com" }))).ok, false);
    const v = await gateways.verify(await token({ upn: "ana@example.com" }));
    assert.equal(v.ok && v.email, "ana@example.com");
    gateways.update(g.id, { enabled: false });
    assert.equal((await gateways.verify(await token({ upn: "ana@example.com" }))).ok, false);
    gateways.update(g.id, { enabled: true, email_claim: "email" });
  });

  it("(11) does not take an address on trust: email_verified must be true, absent counts as not verified unless the gateway is told to trust it", async () => {
    const g = gateways.list()[0];
    const plain = (claims: Record<string, unknown>) => new SignJWT({ sub: "subject-1", ...claims }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(issuer).setAudience("lore-api").setIssuedAt().setExpirationTime("5m").sign(good);
    assert.equal((await gateways.verify(await plain({ email: "a@example.com" }))).ok, false, "not stated: not verified");
    assert.equal((await gateways.verify(await plain({ email: "a@example.com", email_verified: false }))).ok, false);
    assert.equal((await gateways.verify(await plain({ email: "a@example.com", email_verified: true }))).ok, true);
    gateways.update(g.id, { trust_unverified_email: true });
    assert.equal((await gateways.verify(await plain({ email: "a@example.com" }))).ok, true, "a gateway told to trust the provider accepts a missing claim");
    assert.equal((await gateways.verify(await plain({ email: "a@example.com", email_verified: false }))).ok, false, "but never an address the provider says is not verified");
    gateways.update(g.id, { trust_unverified_email: false });
  });

  it("(15) tries every gateway that shares an issuer: a second one with another audience works", async () => {
    const second = gateways.create({ name: "Second gateway", issuer, audience: "other-audience" });
    const t = await new SignJWT({ email: "x@example.com", email_verified: true, sub: "subject-1" }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(issuer).setAudience("other-audience").setIssuedAt().setExpirationTime("5m").sign(good);
    const v = await gateways.verify(t);
    assert.equal(v.ok && v.gateway.name, "Second gateway");
    gateways.remove(second.id);
  });

  it("checks an issuer: its discovery document and its signing keys", async () => {
    assert.equal((await gateways.check(issuer)).ok, true);
    assert.equal((await gateways.check("http://127.0.0.1:1")).ok, false);
  });
});
