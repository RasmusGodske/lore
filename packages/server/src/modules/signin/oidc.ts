import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

import { discover, reach, type Discovery, type ProviderConfig } from "../auth";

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

export interface Identity { email: string; /** true, false, or undefined when the provider does not say */ email_verified: boolean | undefined; subject: string }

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
  return { email, email_verified: typeof payload.email_verified === "boolean" ? payload.email_verified : undefined, subject: String(payload.sub ?? "") };
}
