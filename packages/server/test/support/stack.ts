/**
 * Scaffolding for the "stack" tier: tests that drive a running orchestrator over HTTP,
 * with real Docker sandboxes and a real repository. A test file declares the tier by calling
 * `stackTier()`; absent LORE_TEST_URL and LORE_TEST_ADMIN_TOKEN it returns null and the file skips,
 * so `npm test` stays cheap. `npm run test:stack` runs them against the local compose stack.
 */
import { randomBytes } from "node:crypto";

export interface Stack { url: string; adminToken: string }

export function stackTier(): Stack | null {
  const url = process.env.LORE_TEST_URL;
  const adminToken = process.env.LORE_TEST_ADMIN_TOKEN;
  if (!url || !adminToken) return null;
  // The suite pushes test documents to main. Refuse anything that is not a local stack unless
  // explicitly allowed, so a real knowledge base is never used as a test fixture by accident.
  const host = new URL(url).hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!local && process.env.LORE_TEST_ALLOW_REMOTE !== "1") {
    throw new Error(`refusing to run the stack tier against ${host}: it writes to main. Set LORE_TEST_ALLOW_REMOTE=1 only for a disposable server.`);
  }
  return { url: url.replace(/\/$/, ""), adminToken };
}
export const skipReason = "stack tier: set LORE_TEST_URL and LORE_TEST_ADMIN_TOKEN (npm run test:stack)";

export interface Reply { status: number; json: any; text: string }

/** A made-up client address, so tests that share one server do not share rate-limit buckets. */
export const fakeIp = () => `198.18.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`; // the benchmarking range: 130,000 addresses, so two tests rarely share one

export class Api {
  readonly ip = fakeIp();
  constructor(readonly url: string, readonly token: string) {}

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, raw?: Buffer): Promise<Reply> {
    const res = await fetch(this.url + path, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        "x-forwarded-for": this.ip,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(raw ? { "content-type": "application/octet-stream" } : {}),
        ...headers,
      },
      body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text };
  }

  exec(id: string, command: string, opts: { cwd?: string; timeout_ms?: number } = {}) {
    return this.call("POST", `/sessions/${id}/exec`, { command, ...opts });
  }
  execStdin(id: string, command: string, stdin: Buffer) {
    return this.call("POST", `/sessions/${id}/exec/stdin`, undefined, { "x-lore-command": encodeURIComponent(command) }, stdin);
  }
  async createSession(kb: string, purpose: string, extra: Record<string, unknown> = {}): Promise<string> {
    const r = await this.call("POST", "/sessions", { knowledge_base: kb, purpose, ...extra });
    if (r.status !== 201) throw new Error(`session create failed: ${r.text}`);
    return r.json.id;
  }
  close(id: string) { return this.call("DELETE", `/sessions/${id}`); }
}

/** A throwaway knowledge base (slug returned), so tests never share files. */
export async function freshKb(stack: Stack, description = "a test knowledge base"): Promise<string> {
  const admin = new Api(stack.url, stack.adminToken);
  const slug = `t-${randomBytes(3).toString("hex")}`;
  const r = await admin.call("POST", "/knowledge-bases", { name: `Test ${slug}`, slug, description });
  if (r.status !== 201) throw new Error(`could not create test knowledge base: ${r.text}`);
  return slug;
}

/**
 * A throwaway machine account with its own token, so tests never share identities. (People have no
 * tokens: they sign in. A machine account is the same user to everything that checks access.)
 * Its commits carry `<name>@lore.invalid`.
 */
export async function freshUser(stack: Stack, opts: { admin?: boolean; grants?: Record<string, "read" | "write"> } = {}): Promise<{ api: Api; name: string; email: string; userId: string }> {
  const admin = new Api(stack.url, stack.adminToken);
  const name = `t-${randomBytes(3).toString("hex")}`;
  const made = await admin.call("POST", "/admin/users/machines", { name, label: "test" });
  if (made.status !== 201) throw new Error(`could not create test machine account: ${made.text}`);
  const userId = made.json.user.id;
  if (opts.admin) await admin.call("PATCH", `/admin/users/${userId}`, { admin: true });
  for (const [slug, level] of Object.entries(opts.grants ?? {})) {
    const g = await admin.call("PUT", `/knowledge-bases/${slug}/grants/${userId}`, { level });
    if (g.status !== 200) throw new Error(`could not grant: ${g.text}`);
  }
  return { api: new Api(stack.url, made.json.token.token), name, email: `${name}@lore.invalid`, userId };
}
