import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Admin, signIn } from "./support";

const admin = new Admin();

test("lists the person's access, read only", async ({ page }) => {
  const chrisId = await admin.person("chris@example.com");
  const slug = await admin.knowledgeBase(`Account ${randomBytes(2).toString("hex")}`, []);
  await admin.grant(slug, chrisId, "write");
  await signIn(page, "chris@example.com", "Google", "/my/account");
  const row = page.getByRole("row", { name: new RegExp(slug) });
  await expect(row).toContainText("Read & write");
  await expect(page.getByRole("combobox")).toHaveCount(0); // nothing to change here
  await expect(page.getByText("disabling you or removing a grant stops your apps at once")).toBeVisible();
});

test("shows a connected app and disconnects it", async ({ page }) => {
  await admin.person("ben@example.com");
  await signIn(page, "ben@example.com", "Google", "/my/account");
  await expect(page.getByRole("heading", { name: /ben@example.com|ben/i }).first()).toBeVisible();
  // connect an app the way a client does: register, send the person to approve
  const name = `Test App ${randomBytes(3).toString("hex")}`;
  const redirect = "http://localhost:19999/callback";
  const reg = await page.request.post("/oauth/register", { data: { client_name: name, redirect_uris: [redirect] } });
  expect(reg.ok()).toBeTruthy();
  const client = (await reg.json()).client_id as string;
  const challenge = createHash("sha256").update("v".repeat(50)).digest("base64url");
  const auth = await page.request.get(`/oauth/authorize?response_type=code&client_id=${client}&redirect_uri=${encodeURIComponent(redirect)}&state=s&code_challenge=${challenge}&code_challenge_method=S256`, { maxRedirects: 0 });
  const request = new URL(auth.headers()["location"], "http://x").searchParams.get("request")!;
  const decision = await page.request.post(`/oauth/requests/${request}/decision`, { data: { allow: true }, headers: { "x-lore-csrf": "1" } });
  const code = new URL((await decision.json()).redirect_to).searchParams.get("code")!;
  const token = await page.request.post("/oauth/token", { form: { grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: "v".repeat(50), client_id: client } });
  expect(token.ok()).toBeTruthy();

  await page.reload();
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: `Disconnect ${name}` }).click();
  await expect(row).toHaveCount(0);
  const apps = (await (await page.request.get("/me/apps")).json()) as any[];
  expect(apps.some((a) => a.name === name)).toBe(false);
});
