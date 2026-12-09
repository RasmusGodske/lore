import { createHash, randomBytes } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import { base, Admin, signIn } from "./support";

export const REDIRECT = "http://localhost:19999/callback";
const b64url = (b: Buffer) => b.toString("base64url");

/** What a person's app does against the server with a bearer token: the way an agent opens sessions as the person. */
export class AppApi {
  constructor(private readonly token: string) {}
  async call(method: string, p: string, body?: unknown) {
    const r = await fetch(base + p, { method, headers: { authorization: `Bearer ${this.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${text}`);
    return json;
  }
  open(kb: string, purpose: string, extra: Record<string, unknown> = {}) { return this.call("POST", "/sessions", { knowledge_base: kb, purpose, ...extra }) as Promise<{ id: string }>; }
  exec(id: string, command: string) { return this.call("POST", `/sessions/${id}/exec`, { command }); }
  close(id: string) { return this.call("DELETE", `/sessions/${id}`); }
}

/** Register an OAuth client and start an authorization as the person signed in on `ctx`; resolves to the consent request id and what is needed to finish. */
export async function startAuthorization(ctx: APIRequestContext, name: string) {
  const reg = await (await ctx.post(`${base}/oauth/register`, { data: { client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } })).json();
  const verifier = b64url(randomBytes(32));
  const url = new URL(`${base}/oauth/authorize`);
  const q = { response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: b64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", state: "s1", resource: `${base}/mcp` };
  for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
  const r = await ctx.get(url.toString(), { maxRedirects: 0 });
  const loc = new URL(r.headers()["location"], base);
  return { requestId: loc.searchParams.get("request")!, clientId: reg.client_id as string, verifier };
}

/** The person approves through the API, and the app swaps the code for its token. */
export async function connectApp(page: Page, email: string, name: string): Promise<AppApi> {
  await signIn(page, email);
  await page.waitForURL((u) => !/\/dex\/|\/auth\//.test(u.pathname));
  const a = await startAuthorization(page.request, name);
  const d = await (await page.request.post(`${base}/oauth/requests/${a.requestId}/decision`, { data: { allow: true }, headers: { "x-lore-csrf": "1" } })).json();
  const code = new URL(d.redirect_to).searchParams.get("code")!;
  const t = await (await fetch(`${base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, client_id: a.clientId, code_verifier: a.verifier }) })).json() as any;
  return new AppApi(t.access_token);
}

/** A machine account with write access to the knowledge base, as its own client. */
export async function machine(admin: Admin, slug: string, label = "ui"): Promise<{ api: AppApi; name: string; id: string }> {
  const name = `${label}-${randomBytes(3).toString("hex")}`;
  const m = await admin.call("POST", "/admin/users/machines", { name });
  await admin.grant(slug, m.user.id, "write");
  return { api: new AppApi(m.token.token), name, id: m.user.id };
}
