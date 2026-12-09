/** Subject: a gateway's token is bound to the provider's own id for the person, as sign-in is (review N9). Tier: isolated. */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lore-gwid-"));
process.env.LORE_DATA_DIR = dir;
after(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("gateway tokens and the provider's id (N9)", async () => {
  const { ConfigService } = await import("../config/config.service");
  const { DatabaseService } = await import("../database/database.service");
  const { AuthService } = await import("./auth.service");
  const { TokensService } = await import("./tokens.service");
  const { UsersService } = await import("./users.service");
  const { WebSessionsService } = await import("./web-sessions.service");
  const { AppsService } = await import("./apps.service");
  const config = new ConfigService(); const db = new DatabaseService(config); db.onModuleInit();
  const users = new UsersService(db);
  let subject = "sub-1";
  const gateway = { id: "g1", name: "gw", issuer: "https://idp.example.com" };
  const gateways = { verify: async () => ({ ok: true, gateway, email: "ana@example.com", subject }) } as never;
  const auth = new AuthService(new TokensService(db), users, new WebSessionsService(db), new AppsService(db), gateways, config);
  const jwt = "aaa.bbb.ccc";
  before(() => { users.createPerson("ana@example.com", false); });

  it("accepts the first id seen, and the same one again", async () => {
    assert.equal((await auth.authenticate({ bearer: jwt, peer: "", ip: "x" })).user.email, "ana@example.com");
    assert.equal((await auth.authenticate({ bearer: jwt, peer: "", ip: "x" })).via, "gateway");
  });
  it("refuses the same address when the provider's id for it has changed, until an administrator clears it", async () => {
    subject = "sub-2";
    await assert.rejects(auth.authenticate({ bearer: jwt, peer: "", ip: "x" }), (e: any) => e.getStatus() === 401);
    users.forgetIdentities(users.byEmail("ana@example.com")!.id);
    assert.equal((await auth.authenticate({ bearer: jwt, peer: "", ip: "x" })).user.email, "ana@example.com");
  });
});
