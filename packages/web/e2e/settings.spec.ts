import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { Admin, signIn } from "./support";

const admin = new Admin();
const uid = randomBytes(3).toString("hex");
const S3 = { endpoint: "http://s3:8000", region: "us-east-1", access: "devaccess", secret: "devsecretkey1" };
const ISSUER = "http://localhost:5557/dex";
const INTERNAL = "http://dex-authentik:5556/dex";

type S = { key: string; value: unknown; source: string; secret_set: boolean };
let before: S[] = [];
const keys = (prefix: string) => before.filter((s) => s.key.startsWith(prefix));

test.beforeAll(async () => { await admin.person("admin@example.com", { admin: true }); await admin.person("ben@example.com"); before = await admin.call("GET", "/admin/settings"); });

/** Puts back what the settings were: what a database value was, the default (null) otherwise. */
async function restore(prefixes: string[]) {
  const values: Record<string, unknown> = {};
  const now = (await admin.call("GET", "/admin/settings")) as (S & { locked: boolean })[];
  for (const s of before.filter((b) => prefixes.some((p) => b.key.startsWith(p)))) {
    if (now.find((n) => n.key === s.key)?.locked) continue;
    values[s.key] = s.source === "database" && s.value !== null ? s.value : null;
  }
  await admin.call("PUT", "/admin/settings", { values });
}
async function asAdmin(page: Page, to = "/manage/settings") { await signIn(page, "admin@example.com", "Google", to); await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible(); }
const card = (page: Page, name: string) => page.getByTestId(`card-${name}`);

test("a person who is not an administrator cannot open the settings", async ({ page }) => {
  await signIn(page, "ben@example.com", "Google", "/manage/settings");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toHaveCount(0);
  await expect(page.getByText("Backups", { exact: true })).toHaveCount(0);
});

test("methods set in the environment show locked and cannot be edited or removed", async ({ page }) => {
  await asAdmin(page);
  for (const name of ["Google", "Authentik"]) {
    const row = page.locator(`[data-method="${name}"]`);
    await expect(row).toBeVisible();
    await expect(row).toContainText("Set in the environment");
    await expect(row.getByRole("link", { name: "Edit" })).toHaveCount(0);
    await expect(row.getByRole("button", { name: /Remove/ })).toHaveCount(0);
    await expect(row.getByRole("switch")).toBeDisabled();
  }
  await expect(page.getByTestId("trusted-header")).toContainText("LORE_AUTH_TRUSTED_HEADER");
});

test("a setting from an environment variable shows locked with its variable name", async ({ page }) => {
  const locked = before.find((s: any) => s.locked) as any;
  test.skip(!locked, "no setting is set by the environment on this stack");
  await asAdmin(page);
  const field = page.locator(`[data-setting="${locked.key}"]`).first();
  await expect(field).toContainText(locked.env_name);
  await expect(field.locator("input").first()).toBeDisabled();
});

test("allowed email domains are a list that saves, and is put back", async ({ page }) => {
  try {
    await asAdmin(page);
    const c = card(page, "signing-in");
    const input = c.getByLabel("Add an email domain");
    await input.fill(`a-${uid}.example.com`); await input.press("Enter");
    await input.fill(`b-${uid}.example.org`); await input.press("Enter");
    await c.getByRole("button", { name: "Save signing in" }).click();
    await expect.poll(async () => ((await admin.call("GET", "/admin/settings")) as any[]).find((s) => s.key === "signing_in.allowed_domains").value).toEqual([`a-${uid}.example.com`, `b-${uid}.example.org`]);
    await page.reload();
    await expect(c.getByText(`a-${uid}.example.com`)).toBeVisible();
  } finally { await restore(["signing_in."]); }
});

for (const [bucket, expectation] of [["locked", "Object lock is on"], ["plain", "Object lock is off"]] as const) {
  test(`backups: fill in the stand-in S3 (${bucket}), test the connection, read the object lock, take a backup`, async ({ page }) => {
    test.skip(keys("backups.").some((s: any) => s.locked), "backups are set by the environment here");
    try {
      await asAdmin(page);
      const c = card(page, "backups");
      await c.getByLabel("Endpoint").fill(S3.endpoint);
      await c.getByLabel("Bucket").fill(bucket);
      await c.getByLabel("Region").fill(S3.region);
      await c.getByLabel("Access key ID").fill(S3.access);
      await c.getByLabel("Key prefix").fill(`ui-${uid}/`);
      await c.getByLabel("Secret key").fill(S3.secret);
      await c.getByRole("button", { name: "Save backups" }).click();
      await expect(c.getByText("Saved · never shown again")).toBeVisible();
      // a secret is never shown again, not in the text and not in a field
      await expect(page.locator("body")).not.toContainText(S3.secret);
      expect(await page.locator("input").evaluateAll((els, v) => els.some((e) => (e as HTMLInputElement).value === v), S3.secret)).toBe(false);

      await c.getByRole("button", { name: "Test connection" }).click();
      await expect(c.getByText("Connection works")).toBeVisible();
      await expect(c.getByText(expectation, { exact: true })).toBeVisible();
      if (bucket === "locked") await expect(c.getByTestId("lock-text")).toContainText(/compliance/i);
      else await expect(c.getByTestId("lock-text")).not.toBeEmpty();

      await c.getByRole("button", { name: "Back up now" }).click();
      await expect(c.getByText("Last backup worked")).toBeVisible();
      await expect(page.getByText(/Last backup worked/).locator("..")).toContainText(/just now|minute/);

      // Replace sets a new secret and opens an empty field
      await c.getByRole("button", { name: "Replace" }).click();
      await expect(c.getByLabel("Secret key")).toHaveValue("");
      await c.getByLabel("Secret key").fill(S3.secret);
      await c.getByRole("button", { name: "Save backups" }).click();
      await expect(c.getByText("Saved · never shown again")).toBeVisible();
      await c.getByRole("button", { name: "Test connection" }).click();
      await expect(c.getByText("Connection works")).toBeVisible();
    } finally { await restore(["backups."]); }
  });
}

test("a gateway is added through the dialog, checked, and removed", async ({ page }) => {
  const name = `ui-gw-${uid}`;
  try {
    await asAdmin(page);
    await page.getByRole("button", { name: "Add gateway" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Name").fill(name);
    await d.getByLabel("Issuer address").fill("http://localhost:1/nothing");
    await d.getByLabel("Audience").fill("lore");
    await d.getByRole("button", { name: "Check issuer" }).click();
    await expect(d.getByText("Not found.")).toBeVisible();
    await d.getByLabel("Issuer address").fill(ISSUER);
    await d.getByLabel("Internal address").fill(INTERNAL);
    await d.getByRole("button", { name: "Check issuer" }).click();
    await expect(d.getByText("Issuer found.")).toBeVisible();
    await d.getByRole("button", { name: "Save and turn on" }).click();
    const row = page.locator(`[data-gateway="${name}"]`);
    await expect(row).toBeVisible();
    await expect(row).toContainText("Passes on the person's token");
    await row.getByRole("button", { name: `Remove ${name}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await expect(row).toHaveCount(0);
  } finally {
    for (const g of (await admin.call("GET", "/admin/gateways")) as { id: string; name: string }[]) if (g.name === name) await admin.call("DELETE", `/admin/gateways/${g.id}`);
  }
});

test("the wizard adds an Authentik-kind method, checks the provider, saves without Try it, shows No sign-in yet, and removes it", async ({ page }) => {
  const name = `UI Test ${uid}`;
  try {
    await asAdmin(page);
    await page.getByRole("link", { name: "Add sign-in method" }).click();
    await expect(page).toHaveURL(/\/manage\/settings\/sign-in\/new/);
    await page.getByRole("button", { name: /^Authentik/ }).click();
    await expect(page.getByTestId("guide")).toContainText("In Authentik");
    await page.getByRole("button", { name: /^Microsoft Entra ID/ }).click();
    await expect(page.getByTestId("guide")).toContainText("In Microsoft Entra");
    await page.getByRole("button", { name: /^Authentik/ }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByLabel("Redirect address")).toHaveValue(`${new URL(page.url()).origin}/auth/callback`);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Name on the sign-in button").fill(name);
    await page.getByLabel("Client ID").fill("lore");
    await page.getByLabel("Issuer address").fill(ISSUER);
    await page.getByLabel("Internal address").fill(INTERNAL);
    await page.getByLabel("Client secret").fill("lore-dev-client-secret");
    await page.getByRole("button", { name: "Check provider" }).click();
    await expect(page.getByText("The provider answered.")).toBeVisible();
    await page.getByRole("button", { name: "Save and turn on" }).click();
    await expect(page).toHaveURL(/\/manage\/settings$/);
    const row = page.locator(`[data-method="${name}"]`);
    await expect(row).toContainText("No sign-in yet");
    await expect(row.getByRole("switch")).toBeChecked();
    await expect(page.locator("body")).not.toContainText("lore-dev-client-secret");
    await row.getByRole("button", { name: `Remove ${name}` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await expect(row).toHaveCount(0);
  } finally {
    for (const m of (await admin.call("GET", "/admin/signin-methods")) as { id: string; name: string; from_env: boolean }[]) if (m.name === name && !m.from_env) await admin.call("DELETE", `/admin/signin-methods/${m.id}`);
  }
});
