/**
 * Drives the development stand-in provider (Dex, see dev/) the way a browser would, so a test can
 * sign in for real: follow lore's redirect to the provider, post the stand-in user's password,
 * and hand the provider's answer back to lore's callback. Needs dev/up.sh and dev/lore-up.sh.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const dexPassword = (): string | null => {
  if (process.env.LORE_TEST_DEMO_PASSWORD) return process.env.LORE_TEST_DEMO_PASSWORD;
  const f = path.join(os.homedir(), ".lore-dev", "demo-password");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim() : null;
};

/** Whether the stand-in providers answer where lore's sign-in methods point. */
export async function dexAvailable(url: string): Promise<boolean> {
  if (!dexPassword()) return false;
  try { const r = await fetch(`${url}/auth/methods`); return ((await r.json()) as unknown[]).length > 0; } catch { return false; }
}

export interface Landing { status: number; location: string; cookie: string | null; binding: string }

const cookiesFrom = (res: Response, jar: Map<string, string>) => {
  for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); jar.set(kv.slice(0, i), kv.slice(i + 1)); }
};
const header = (jar: Map<string, string>) => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");

/** Start at `startPath` on lore, sign in at the provider as `email`, and return what lore's callback answered. */
export async function signInAs(lore: string, startPath: string, email: string, opts: { cookie?: string; withoutBinding?: boolean } = {}): Promise<Landing & { callbackUrl: string }> {
  const ip = `198.18.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`; // its own client address: sign-ins are rate limited per address
  const start = await fetch(lore + startPath, { redirect: "manual", headers: { "x-forwarded-for": ip, ...(opts.cookie ? { cookie: `lore_session=${opts.cookie}` } : {}) } });
  const binding = start.headers.getSetCookie().find((c) => c.startsWith("lore_login="))?.split(";")[0] ?? "";
  const toProvider = start.headers.get("location");
  if (start.status !== 302 || !toProvider) throw new Error(`start did not redirect: ${start.status} ${await start.text()}`);
  const jar = new Map<string, string>();
  let url = toProvider;
  let res = await fetch(url, { redirect: "manual" });
  cookiesFrom(res, jar);
  // Dex sends the browser through a few redirects to its login form.
  for (let i = 0; i < 6 && res.status >= 300 && res.status < 400; i++) {
    url = new URL(res.headers.get("location")!, url).toString();
    res = await fetch(url, { redirect: "manual", headers: { cookie: header(jar) } });
    cookiesFrom(res, jar);
  }
  const html = await res.text();
  const found = /<form[^>]*action="([^"]*)"/.exec(html);
  if (!found) throw new Error(`no login form at ${url}: ${html.slice(0, 200)}`);
  const action = found[1].replace(/&amp;/g, "&") || url; // an empty action posts back to the same address
  const post = await fetch(new URL(action, url), {
    method: "POST", redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: header(jar) },
    body: new URLSearchParams({ login: email, password: dexPassword()! }),
  });
  cookiesFrom(post, jar);
  let next = post.headers.get("location");
  for (let i = 0; i < 6 && next && !next.startsWith(lore); i++) {
    const r = await fetch(new URL(next, url), { redirect: "manual", headers: { cookie: header(jar) } });
    cookiesFrom(r, jar);
    next = r.headers.get("location");
  }
  if (!next || !next.startsWith(lore)) throw new Error(`the provider did not send us back to lore: ${next}`);
  const back = await fetch(next, { redirect: "manual", headers: { "x-forwarded-for": ip, ...(binding && !opts.withoutBinding ? { cookie: binding } : {}) } });
  const sc = back.headers.getSetCookie().find((c) => c.startsWith("lore_session="));
  return { status: back.status, location: back.headers.get("location") ?? "", cookie: sc ? sc.split(";")[0].slice("lore_session=".length) : null, callbackUrl: next, binding };
}

/**
 * A provider-issued ID token for `email`, the way a gateway in front of lore would hold one: sign in at the
 * stand-in provider on `port` for the client "lore" and trade the code for the token ourselves.
 */
export async function idTokenFor(email: string, port = 5557, redirect = "http://localhost:8480/auth/callback"): Promise<string> {
  const issuer = `http://localhost:${port}/dex`;
  let url = `${issuer}/auth?${new URLSearchParams({ client_id: "lore", redirect_uri: redirect, response_type: "code", scope: "openid email", state: "t" })}`;
  const jar = new Map<string, string>();
  let res = await fetch(url, { redirect: "manual" });
  cookiesFrom(res, jar);
  for (let i = 0; i < 6 && res.status >= 300 && res.status < 400; i++) {
    url = new URL(res.headers.get("location")!, url).toString();
    res = await fetch(url, { redirect: "manual", headers: { cookie: header(jar) } });
    cookiesFrom(res, jar);
  }
  const html = await res.text();
  const form = /<form[^>]*action="([^"]*)"/.exec(html);
  if (!form) throw new Error("no login form");
  const post = await fetch(new URL(form[1].replace(/&amp;/g, "&") || url, url), {
    method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: header(jar) },
    body: new URLSearchParams({ login: email, password: dexPassword()! }),
  });
  cookiesFrom(post, jar);
  let next = post.headers.get("location");
  for (let i = 0; i < 6 && next && !next.startsWith(redirect); i++) {
    const r = await fetch(new URL(next, url), { redirect: "manual", headers: { cookie: header(jar) } });
    cookiesFrom(r, jar);
    next = r.headers.get("location");
  }
  const code = next ? new URL(next).searchParams.get("code") : null;
  if (!code) throw new Error(`no code from the provider: ${next}`);
  const tok = await fetch(`${issuer}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Basic " + Buffer.from("lore:lore-dev-client-secret").toString("base64") },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect }),
  });
  const j = (await tok.json()) as { id_token?: string };
  if (!j.id_token) throw new Error(`no id_token: ${JSON.stringify(j)}`);
  return j.id_token;
}
