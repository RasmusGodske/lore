/**
 * Subject: the trusted identity header (auth/README.md, spec 04 "Identity and auth"): who a
 * request is when a login proxy in front of lore names the person.
 * Tier: isolated. A real SQLite database in a temporary directory; no HTTP, no Docker.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ConfigService } from "../config";
import { DatabaseService } from "../database";
import { TransportError } from "../api";
import { AuthService } from "./auth.service";
import { TokensService } from "./tokens.service";
import { UsersService } from "./users.service";
import { WebSessionsService } from "./web-sessions.service";
import { AppsService } from "./apps.service";
import { GatewaysService } from "./gateways.service";
import { parseTrustedProxies } from "./trusted-proxies";

const PROXY = "10.0.0.7";
const ELSEWHERE = "203.0.113.9";

function build(env: Record<string, string>) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  try {
    const config = new ConfigService();
    const db = new DatabaseService(config);
    const users = new UsersService(db);
    const tokens = new TokensService(db);
    return { db, users, tokens, auth: new AuthService(tokens, users, new WebSessionsService(db), new AppsService(db), new GatewaysService(db), config) };
  } finally {
    process.env = saved;
  }
}

const refused = (p: Promise<unknown>, message: RegExp) =>
  assert.rejects(p, (e: unknown) => e instanceof TransportError && e.code === 101 && message.test((e.getResponse() as { error: { message: string } }).error.message));

describe("trusted identity header", () => {
  let dir: string;
  let s: ReturnType<typeof build>;
  let bearer: string;
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "lore-auth-"));
    s = build({ LORE_DATA_DIR: dir, LORE_AUTH_TRUSTED_HEADER: "X-Forwarded-Email", LORE_AUTH_TRUSTED_PROXIES: "10.0.0.0/24, fd00::/8" });
    const bot = s.users.createMachine("bot");
    bearer = s.tokens.create(bot.id, "agent").token;
    for (const e of ["alice@example.com", "carol@example.com", "dave@example.com", "erin@example.com"]) s.users.createPerson(e, false);
  });
  after(() => { s.db.onModuleDestroy(); fs.rmSync(dir, { recursive: true, force: true }); });

  it("makes the named person the principal when a trusted proxy sends the header", async () => {
    const p = await s.auth.authenticate({ identity: "Alice@Example.com", peer: PROXY, ip: "198.51.100.4" });
    assert.equal(p.user.email, "alice@example.com");
    assert.equal(p.user.is_admin, 0);
    assert.equal(p.token.label, "proxy");
    assert.equal(p.token.user_id, p.user.id);
    assert.equal(p.ip, "198.51.100.4");
  });

  it("creates nobody: someone not on the list is refused, and a person has one proxy credential", async () => {
    await refused(s.auth.authenticate({ identity: "stranger@example.com", peer: PROXY, ip: PROXY }), /not on the list/);
    assert.equal(s.users.byEmail("stranger@example.com"), undefined);
    const first = await s.auth.authenticate({ identity: "carol@example.com", peer: PROXY, ip: PROXY });
    const again = await s.auth.authenticate({ identity: "carol@example.com", peer: "::ffff:10.0.0.9", ip: PROXY });
    assert.equal(again.token.id, first.token.id, "one proxy credential per person, so the audit log names one token");
    assert.equal(s.tokens.listForUser(first.user.id).length, 1);
  });

  it("refuses a machine account or a disabled person named by the header", async () => {
    await refused(s.auth.authenticate({ identity: "bot@example.com", peer: PROXY, ip: PROXY }), /not on the list/);
    const frank = s.users.createPerson("frank@example.com", false);
    s.users.update(frank.id, { disabled: true });
    await refused(s.auth.authenticate({ identity: "frank@example.com", peer: PROXY, ip: PROXY }), /disabled/);
  });

  it("refuses the header from an untrusted address, even with a valid bearer token beside it", async () => {
    await refused(s.auth.authenticate({ identity: "alice@example.com", peer: ELSEWHERE, ip: ELSEWHERE }), /only accepted from a trusted proxy/);
    await refused(s.auth.authenticate({ identity: "alice@example.com", bearer, peer: ELSEWHERE, ip: ELSEWHERE }), /only accepted from a trusted proxy/);
    await refused(s.auth.authenticate({ identity: "mallory@example.com", peer: "", ip: "" }), /trusted proxy/);
  });

  it("falls back to the bearer token when a trusted proxy sends no header", async () => {
    assert.equal((await s.auth.authenticate({ bearer, peer: PROXY, ip: PROXY })).user.name, "bot");
    assert.equal((await s.auth.authenticate({ bearer, identity: "  ", peer: PROXY, ip: PROXY })).user.name, "bot", "an empty header is no header");
    await refused(s.auth.authenticate({ peer: PROXY, ip: PROXY }), /missing bearer token/);
  });

  it("lets a lore token beside the header decide, so an agent keeps its own attribution through the proxy", async () => {
    const p = await s.auth.authenticate({ identity: "alice@example.com", bearer, peer: PROXY, ip: PROXY });
    assert.equal(p.user.name, "bot");
    assert.equal(p.token.label, "agent");
  });

  it("refuses a revoked lore token beside the header instead of falling back to the header", async () => {
    const bot = s.users.byName("bot")!;
    const minted = s.tokens.create(bot.id, "leaked");
    s.tokens.revoke(minted.row.id);
    await refused(s.auth.authenticate({ identity: "alice@example.com", bearer: minted.token, peer: PROXY, ip: PROXY }), /invalid or revoked/);
    await refused(s.auth.authenticate({ identity: "alice@example.com", bearer: `lore_${"0".repeat(48)}`, peer: PROXY, ip: PROXY }), /invalid or revoked/);
  });

  it("ignores a bearer that is not a lore token beside the header, such as the proxy's own credential", async () => {
    const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9.c2ln";
    assert.equal((await s.auth.authenticate({ identity: "alice@example.com", bearer: jwt, peer: PROXY, ip: PROXY })).user.email, "alice@example.com");
    await refused(s.auth.authenticate({ bearer: jwt, peer: PROXY, ip: PROXY }), /not accepted/); // alone, a token must come from a gateway
  });

  it("keeps bearer tokens working from anywhere", async () => {
    assert.equal((await s.auth.authenticate({ bearer, peer: ELSEWHERE, ip: ELSEWHERE })).user.name, "bot");
  });

  it("refuses an identity that is not an email address, or a header sent twice", async () => {
    await refused(s.auth.authenticate({ identity: "Not A Name", peer: PROXY, ip: PROXY }), /not an email address/);
    await refused(s.auth.authenticate({ identity: ["a@example.com", "b@example.com"], peer: PROXY, ip: PROXY }), /more than once/);
  });

  it("refuses a person whose proxy credential was revoked", async () => {
    const p = await s.auth.authenticate({ identity: "dave@example.com", peer: PROXY, ip: PROXY });
    s.tokens.revoke(p.token.id);
    await refused(s.auth.authenticate({ identity: "dave@example.com", peer: PROXY, ip: PROXY }), /revoked/);
    assert.equal(s.tokens.restore(p.token.id), true, "a revocation made by mistake can be lifted");
    assert.equal((await s.auth.authenticate({ identity: "dave@example.com", peer: PROXY, ip: PROXY })).user.id, p.user.id);
  });

  it("the proxy credential is not a bearer token", async () => {
    const p = await s.auth.authenticate({ identity: "erin@example.com", peer: PROXY, ip: PROXY });
    await refused(s.auth.authenticate({ bearer: p.token.token_hash, peer: ELSEWHERE, ip: ELSEWHERE }), /invalid or revoked/);
  });
});

describe("trusted identity header, switched off", () => {
  it("ignores the header entirely; only bearer tokens count", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lore-auth-"));
    const s = build({ LORE_DATA_DIR: dir });
    try {
      assert.equal(s.auth.trustedHeader, null);
      await refused(s.auth.authenticate({ peer: PROXY, ip: PROXY }), /missing bearer token/);
    } finally { s.db.onModuleDestroy(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("trusted proxy list", () => {
  it("matches addresses and CIDRs of both families, including IPv4-mapped IPv6 peers", () => {
    const trusted = parseTrustedProxies("172.18.0.0/16 127.0.0.1,::1  fd00::/8");
    assert.equal(trusted("172.18.4.2"), true);
    assert.equal(trusted("::ffff:172.18.4.2"), true);
    assert.equal(trusted("127.0.0.1"), true);
    assert.equal(trusted("::1"), true);
    assert.equal(trusted("fd12::5"), true);
    assert.equal(trusted("172.19.0.1"), false);
    assert.equal(trusted("127.0.0.2"), false);
    assert.equal(trusted(""), false);
  });

  it("fails on an entry that is neither an address nor a CIDR", () => {
    for (const bad of ["proxy.internal", "10.0.0.0/33", "10.0.0.1/8/1", "10.0.0/8", "", " , "]) {
      assert.throws(() => parseTrustedProxies(bad), /LORE_AUTH_TRUSTED_PROXIES/, bad);
    }
  });
});

describe("trusted header settings", () => {
  it("must be set together", async () => {
    const { EnvSchema } = await import("../config/config.service");
    assert.throws(() => EnvSchema.parse({ LORE_AUTH_TRUSTED_HEADER: "X-Forwarded-Email" }), /set together/);
    assert.throws(() => EnvSchema.parse({ LORE_AUTH_TRUSTED_PROXIES: "10.0.0.1" }), /set together/);
    assert.doesNotThrow(() => EnvSchema.parse({ LORE_AUTH_TRUSTED_HEADER: "X-Forwarded-Email", LORE_AUTH_TRUSTED_PROXIES: "10.0.0.1" }));
  });
});
