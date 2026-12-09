/**
 * Subject: connecting an MCP client as a person, as oauth/README.md promises, with the real MCP
 * client library doing the protocol (discovery, registration, PKCE, code, token, refresh) and a
 * "browser" that signs in at the stand-in provider and approves. Tier: stack + stand-ins.
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { stackTier, skipReason, Api, freshKb } from "../../../test/support/stack";
import { dexAvailable, signInAs } from "../../../test/support/dex";

const stack = stackTier();
const REDIRECT = "http://localhost:19999/callback";

describe("connecting an app", { skip: stack ? false : skipReason }, async () => {
  const have = stack ? await dexAvailable(stack.url) : false;
  if (stack && !have) { it("needs the stand-in providers", { skip: true }, () => undefined); return; }
  const lore = stack!.url;
  const root = new Api(stack!.url, stack!.adminToken);
  const email = "ana@example.com";
  let userId: string; let kb: string; let browser: string;

  before(async () => {
    const list = (await root.call("GET", "/admin/users")).json as any[];
    userId = list.find((u) => u.email === email)?.id ?? (await root.call("POST", "/admin/users", { email })).json.id;
    await root.call("PATCH", `/admin/users/${userId}`, { disabled: false });
    kb = await freshKb(stack!, "Customers and how we talk to them");
    await root.call("PUT", `/knowledge-bases/${kb}/grants/${userId}`, { level: "write" });
    browser = (await signInAs(lore, "/auth/start/google", email)).cookie!;
  });

  const cookie = () => ({ cookie: `lore_session=${browser}` });

  /** A client the way a real one is: it keeps what it learns, and sends the person to a browser. */
  class Provider implements OAuthClientProvider {
    info?: OAuthClientInformationMixed; saved?: OAuthTokens; verifier = ""; approve = true; sentTo?: URL;
    get redirectUrl() { return REDIRECT; }
    get clientMetadata() { return { client_name: "Test Claude", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }; }
    clientInformation() { return this.info; }
    saveClientInformation(i: OAuthClientInformationMixed) { this.info = i; }
    tokens() { return this.saved; }
    saveTokens(t: OAuthTokens) { this.saved = t; }
    saveCodeVerifier(v: string) { this.verifier = v; }
    codeVerifier() { return this.verifier; }
    redirectToAuthorization(u: URL) { this.sentTo = u; }
  }

  /** What the person does in the browser once the client sends them to lore: approve, and come back with a code. */
  async function approveInBrowser(authUrl: URL, allow = true): Promise<URL> {
    const r1 = await fetch(authUrl, { redirect: "manual", headers: cookie() });
    assert.equal(r1.status, 302);
    const connect = new URL(r1.headers.get("location")!, lore);
    assert.equal(connect.pathname, "/connect");
    const id = connect.searchParams.get("request")!;
    const info = await (await fetch(`${lore}/oauth/requests/${id}`, { headers: cookie() })).json() as any;
    assert.equal(info.app, "Test Claude");
    assert.equal(info.person, email);
    assert.ok(info.access.some((a: any) => a.slug === kb && a.grant === "write"));
    const d = await fetch(`${lore}/oauth/requests/${id}/decision`, { method: "POST", headers: { ...cookie(), "content-type": "application/json", "x-lore-csrf": "1" }, body: JSON.stringify({ allow }) });
    return new URL(((await d.json()) as any).redirect_to);
  }

  async function connect(p: Provider) {
    const t1 = new StreamableHTTPClientTransport(new URL(`${lore}/mcp`), { authProvider: p });
    await assert.rejects(new Client({ name: "t", version: "1" }).connect(t1), UnauthorizedError);
    const back = await approveInBrowser(p.sentTo!);
    assert.equal(back.origin + back.pathname, REDIRECT);
    assert.equal(back.searchParams.get("state") ?? "", p.sentTo!.searchParams.get("state") ?? "");
    await t1.finishAuth(back.searchParams.get("code")!);
    const client = new Client({ name: "t", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${lore}/mcp`), { authProvider: p }));
    return client;
  }

  it("tells an unauthenticated MCP client where to sign in", async () => {
    const r = await fetch(`${lore}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate") ?? "", /resource_metadata="[^"]+\/\.well-known\/oauth-protected-resource"/);
    const rs = await (await fetch(`${lore}/.well-known/oauth-protected-resource`)).json() as any;
    assert.equal(rs.resource, `${lore}/mcp`);
    const as = await (await fetch(`${lore}/.well-known/oauth-authorization-server`)).json() as any;
    assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
    assert.ok(as.registration_endpoint && as.token_endpoint && as.authorization_endpoint);
  });

  it("connects a real MCP client end to end, acting as the person with exactly their access", async () => {
    const p = new Provider();
    const client = await connect(p);
    assert.ok(p.saved?.access_token?.startsWith("lorea_"));
    const tools = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(tools.includes("lore_knowledge_bases") && tools.includes("lore_shell"));
    const res = await client.callTool({ name: "lore_knowledge_bases", arguments: {} }) as any;
    assert.match(res.content[0].text, new RegExp(`slug: ${kb}`));
    assert.match(res.content[0].text, /Customers and how we talk to them/);
    // it can do what the person can: open a session, write, and have it committed as them
    const created = await client.callTool({ name: "lore_session_create", arguments: { knowledge_base: kb, purpose: "Written by a connected app" } }) as any;
    const sid = /session_id: (\w+)/.exec(created.content[0].text)![1];
    await client.callTool({ name: "lore_shell", arguments: { session_id: sid, command: `echo hi > from-app-${sid}.md` } });
    const closed = await client.callTool({ name: "lore_session_close", arguments: { session_id: sid } }) as any;
    assert.match(closed.content[0].text, /committed/);
    const mine = await (await fetch(`${lore}/sessions/${sid}`, { headers: cookie() })).json() as any;
    assert.equal(mine.token_label, "Test Claude");
    await client.close();
  });

  it("lists the app on the person's page, and Disconnect stops it at once", async () => {
    const p = new Provider(); await connect(p);
    const apps = await (await fetch(`${lore}/me/apps`, { headers: cookie() })).json() as any[];
    const mine = apps.filter((a) => a.name === "Test Claude").at(-1); // the one just connected
    assert.ok(mine);
    assert.equal((await fetch(`${lore}/me/apps/${mine.id}`, { method: "DELETE", headers: { ...cookie(), "x-lore-csrf": "1" } })).status, 200);
    const direct = await fetch(`${lore}/mcp`, { method: "POST", headers: { authorization: `Bearer ${p.saved!.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
    assert.equal(direct.status, 401);
    const refresh = await fetch(`${lore}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: p.saved!.refresh_token!, client_id: (p.info as any).client_id }) });
    assert.equal(refresh.status, 400);
  });

  it("stops a person's apps when they are disabled, or lose their access", async () => {
    const p = new Provider(); await connect(p);
    const call = () => fetch(`${lore}/knowledge-bases`, { headers: { authorization: `Bearer ${p.saved!.access_token}` } });
    assert.equal((await call()).status, 200);
    await root.call("DELETE", `/knowledge-bases/${kb}/grants/${userId}`);
    assert.equal((await (await call()).json() as any[]).some((k) => k.slug === kb), false);
    await root.call("PUT", `/knowledge-bases/${kb}/grants/${userId}`, { level: "write" });
    await root.call("PATCH", `/admin/users/${userId}`, { disabled: true });
    assert.equal((await call()).status, 401);
    await root.call("PATCH", `/admin/users/${userId}`, { disabled: false });
    browser = (await signInAs(lore, "/auth/start/google", email)).cookie!;
  });

  it("rotates refresh tokens, and treats a spent one as theft", async () => {
    const p = new Provider(); await connect(p);
    const clientId = (p.info as any).client_id;
    const first = p.saved!;
    const body = (rt: string) => new URLSearchParams({ grant_type: "refresh_token", refresh_token: rt, client_id: clientId });
    const post = (b: URLSearchParams) => fetch(`${lore}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: b });
    const r1 = await post(body(first.refresh_token!));
    assert.equal(r1.status, 200);
    const second = (await r1.json()) as any;
    assert.notEqual(second.refresh_token, first.refresh_token);
    await new Promise((r) => setTimeout(r, 11_000)); // past the few seconds in which a second refresh is taken for a client fanning out
    assert.equal((await post(body(first.refresh_token!))).status, 400); // replay
    assert.equal((await post(body(second.refresh_token))).status, 400); // and now the whole grant is gone
  });

  it("refuses what a careful server must: bad redirect addresses, missing PKCE, unknown clients, a code used twice", async () => {
    const reg = async (uris: string[]) => fetch(`${lore}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Test Claude", redirect_uris: uris }) });
    assert.equal((await reg(["http://evil.example.org/cb"])).status, 400);
    assert.equal((await reg(["javascript:alert(1)"])).status, 400);
    assert.equal((await reg(["https://app.example.com/cb#frag"])).status, 400);
    assert.equal((await reg([])).status, 400);
    const c = (await (await reg([REDIRECT])).json()) as any;
    const base = `${lore}/oauth/authorize?response_type=code&client_id=${c.client_id}&redirect_uri=${encodeURIComponent(REDIRECT)}&state=s`;
    assert.equal((await fetch(`${base}&redirect_uri=${encodeURIComponent("http://localhost:1/other")}`, { redirect: "manual" })).status, 400); // no bounce to an unregistered address
    assert.equal((await fetch(`${lore}/oauth/authorize?response_type=code&client_id=nope&redirect_uri=${encodeURIComponent(REDIRECT)}`, { redirect: "manual" })).status, 400);
    const noPkce = await fetch(base, { redirect: "manual", headers: cookie() });
    assert.match(noPkce.headers.get("location")!, /^http:\/\/localhost:19999\/callback\?.*error=invalid_request/);
    // a valid request, approved, whose code is then spent twice
    const verifier = "v".repeat(50);
    const { createHash } = await import("node:crypto");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const back = await approveInBrowser(new URL(`${base}&code_challenge=${challenge}&code_challenge_method=S256`));
    const code = back.searchParams.get("code")!;
    const redeem = (v: string) => fetch(`${lore}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: v, client_id: c.client_id }) });
    assert.equal((await redeem("wrong".repeat(10))).status, 400); // wrong verifier: the code is spent anyway
    const again = await redeem(verifier);
    assert.equal(again.status, 400);
  });
});
