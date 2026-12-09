import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

/** What lore needs to know about an OpenID Connect provider, read from its discovery document. */
export interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_endpoint_auth_methods_supported?: string[];
}

export interface ProviderConfig {
  issuer: string;
  client_id: string;
  client_secret: string;
  /** Where lore itself reaches the provider, when that differs from the address people use (the issuer). */
  internal_address?: string | null;
}

const trim = (u: string) => u.replace(/\/+$/, "");

/** Server-to-server address of an endpoint the provider published under its public issuer address. */
export function reach(url: string, p: Pick<ProviderConfig, "issuer" | "internal_address">): string {
  if (!p.internal_address) return url;
  const issuer = trim(p.issuer);
  return url.startsWith(issuer) ? trim(p.internal_address) + url.slice(issuer.length) : url;
}

const cache = new Map<string, { at: number; doc: Discovery }>();

export async function discover(p: Pick<ProviderConfig, "issuer" | "internal_address">, fresh = false): Promise<Discovery> {
  const key = `${p.issuer}|${p.internal_address ?? ""}`;
  const hit = cache.get(key);
  if (hit && !fresh && Date.now() - hit.at < 600_000) return hit.doc;
  const url = reach(`${trim(p.issuer)}/.well-known/openid-configuration`, p);
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) }).catch((e) => { throw new Error(`could not reach ${url}: ${e.message}`); });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const doc = (await res.json()) as Discovery;
  if (trim(doc.issuer ?? "") !== trim(p.issuer)) throw new Error(`the provider says its issuer is ${doc.issuer}, not ${p.issuer}`);
  for (const f of ["authorization_endpoint", "token_endpoint", "jwks_uri"] as const) if (!doc[f]) throw new Error(`the provider's discovery document has no ${f}`);
  cache.set(key, { at: Date.now(), doc });
  return doc;
}

export const randomUrlSafe = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const challengeFor = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export function authorizationUrl(doc: Discovery, p: ProviderConfig, a: { redirectUri: string; state: string; nonce: string; verifier: string; loginHint?: string }): string {
  const u = new URL(doc.authorization_endpoint);
  u.search = new URLSearchParams({
    response_type: "code", client_id: p.client_id, redirect_uri: a.redirectUri, scope: "openid email profile",
    state: a.state, nonce: a.nonce, code_challenge: challengeFor(a.verifier), code_challenge_method: "S256",
    ...(a.loginHint ? { login_hint: a.loginHint } : {}),
  }).toString();
  return u.toString();
}

export interface Identity { email: string; email_verified: boolean; subject: string }

/** Trade the code for tokens and check the ID token: signature (from the provider's keys), issuer, audience, expiry, nonce. */
export async function completeLogin(doc: Discovery, p: ProviderConfig, a: { code: string; redirectUri: string; verifier: string; nonce: string }): Promise<Identity> {
  const body = new URLSearchParams({ grant_type: "authorization_code", code: a.code, redirect_uri: a.redirectUri, code_verifier: a.verifier, client_id: p.client_id });
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  const basic = !doc.token_endpoint_auth_methods_supported || doc.token_endpoint_auth_methods_supported.includes("client_secret_basic");
  if (basic) headers.authorization = "Basic " + Buffer.from(`${encodeURIComponent(p.client_id)}:${encodeURIComponent(p.client_secret)}`).toString("base64");
  else body.set("client_secret", p.client_secret);
  const res = await fetch(reach(doc.token_endpoint, p), { method: "POST", headers, body, signal: AbortSignal.timeout(10000) });
  const json = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !json.id_token) throw new Error(`the provider refused the code: ${json.error_description ?? json.error ?? res.status}`);
  const jwks = createRemoteJWKSet(new URL(reach(doc.jwks_uri, p)));
  const { payload } = await jwtVerify(json.id_token, jwks, { issuer: doc.issuer, audience: p.client_id, clockTolerance: 30 });
  if (payload.nonce !== a.nonce) throw new Error("the ID token's nonce does not match this sign-in");
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  return { email, email_verified: payload.email_verified !== false, subject: String(payload.sub ?? "") };
}
