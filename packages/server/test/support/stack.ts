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

export class Api {
  constructor(readonly url: string, readonly token: string) {}

  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, raw?: Buffer): Promise<Reply> {
    const res = await fetch(this.url + path, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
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

/** A throwaway user with its own token and, optionally, a grant on knowledge bases, so tests never share identities. */
export async function freshUser(stack: Stack, opts: { admin?: boolean; grants?: Record<string, "read" | "write">; email?: boolean } = {}): Promise<{ api: Api; name: string; userId: string }> {
  const admin = new Api(stack.url, stack.adminToken);
  const name = opts.email === false ? `t-${randomBytes(3).toString("hex")}` : `t-${randomBytes(3).toString("hex")}@example.com`;
  const user = await admin.call("POST", "/admin/users", { name, admin: !!opts.admin });
  if (user.status !== 201) throw new Error(`could not create test user: ${user.text}`);
  for (const [slug, level] of Object.entries(opts.grants ?? {})) {
    const g = await admin.call("PUT", `/knowledge-bases/${slug}/grants/${user.json.id}`, { level });
    if (g.status !== 200) throw new Error(`could not grant: ${g.text}`);
  }
  const token = await admin.call("POST", `/admin/users/${user.json.id}/tokens`, { label: "test" });
  if (token.status !== 201) throw new Error(`could not mint test token: ${token.text}`);
  return { api: new Api(stack.url, token.json.token), name, userId: user.json.id };
}
