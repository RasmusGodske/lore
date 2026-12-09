import { createHash, randomBytes } from "node:crypto";

/** Connect an app as the person behind `cookie` (a browser session), by hand: register, authorize, approve, trade the code. Returns the app's tokens. */
export async function connectApp(lore: string, cookie: string, name = "Test app", ip = `198.18.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`) {
  const h = { "x-forwarded-for": ip };
  const redirect = "http://localhost:19998/cb";
  const reg = await fetch(`${lore}/oauth/register`, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect] }) });
  const client = (await reg.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authz = await fetch(`${lore}/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "s" })}`, { redirect: "manual", headers: { ...h, cookie: `lore_session=${cookie}` } });
  const request = new URL(authz.headers.get("location")!, lore).searchParams.get("request")!;
  const decided = await fetch(`${lore}/oauth/requests/${request}/decision`, { method: "POST", headers: { ...h, cookie: `lore_session=${cookie}`, "content-type": "application/json", "x-lore-csrf": "1" }, body: JSON.stringify({ allow: true }) });
  const code = new URL(((await decided.json()) as { redirect_to: string }).redirect_to).searchParams.get("code")!;
  const token = async (body: Record<string, string>) => fetch(`${lore}/oauth/token`, { method: "POST", headers: { ...h, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  const t = (await (await token({ grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier, client_id: client.client_id })).json()) as { access_token: string; refresh_token: string };
  return { clientId: client.client_id, accessToken: t.access_token, refreshToken: t.refresh_token, token, redirect, request };
}
