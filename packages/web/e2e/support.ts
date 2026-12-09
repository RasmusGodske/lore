import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";

export const base = process.env.LORE_TEST_URL ?? "http://localhost:8480";
const adminToken = () => process.env.LORE_TEST_ADMIN_TOKEN ?? fs.readFileSync(path.resolve(process.cwd(), "../../data/.token-dev"), "utf8").trim();
export const password = () => process.env.LORE_TEST_DEMO_PASSWORD ?? fs.readFileSync(path.join(os.homedir(), ".lore-dev", "demo-password"), "utf8").trim();

/** The server's API as an administrator, to arrange what a test looks at. */
export class Admin {
  constructor(private readonly token: string = adminToken(), private readonly url = base) {}
  async call(method: string, p: string, body?: unknown) {
    const r = await fetch(this.url + p, { method, headers: { authorization: `Bearer ${this.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
    if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${text}`);
    return json;
  }
  /** A person on the list (by email), enabled, created if need be. */
  async person(email: string, opts: { admin?: boolean } = {}): Promise<string> {
    const users = (await this.call("GET", "/admin/users")) as any[];
    const found = users.find((u) => u.email === email);
    const id = found?.id ?? (await this.call("POST", "/admin/users", { email, admin: !!opts.admin })).id;
    await this.call("PATCH", `/admin/users/${id}`, { disabled: false, admin: !!opts.admin });
    return id;
  }
  /** A knowledge base with some files committed through real sessions, as a throwaway machine account. */
  async knowledgeBase(name: string, files: { purpose: string; command: string }[]): Promise<string> {
    const slug = `ui-${randomBytes(3).toString("hex")}`;
    await this.call("POST", "/knowledge-bases", { name, slug, description: `The ${name} knowledge base, for a test.` });
    const m = await this.call("POST", "/admin/users/machines", { name: `ui-${randomBytes(3).toString("hex")}` });
    await this.call("PUT", `/knowledge-bases/${slug}/grants/${m.user.id}`, { level: "write" });
    const w = new Admin(m.token.token);
    for (const f of files) {
      const s = await w.call("POST", "/sessions", { knowledge_base: slug, purpose: f.purpose });
      await w.call("POST", `/sessions/${s.id}/exec`, { command: f.command });
      const closed = await w.call("DELETE", `/sessions/${s.id}`);
      if (closed.changes !== "committed") throw new Error(`session did not commit: ${JSON.stringify(closed)}`);
    }
    return slug;
  }
  grant(slug: string, userId: string, level: "read" | "write") { return this.call("PUT", `/knowledge-bases/${slug}/grants/${userId}`, { level }); }
}

/** Sign in as `email` through the real sign-in page and the stand-in provider, the way a person does. */
export async function signIn(page: Page, email: string, method = "Google", returnTo = "/") {
  await page.goto(`/signin?return=${encodeURIComponent(returnTo)}`);
  await page.getByRole("link", { name: `Continue with ${method}` }).click();
  await page.waitForURL(/\/dex\//);
  await page.locator('input[name="login"]').fill(email);
  await page.locator('input[name="password"]').fill(password());
  await page.locator('button[type="submit"], input[type="submit"]').first().click();
}
