import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Admin, signIn } from "./support";

const admin = new Admin();
const uniq = () => randomBytes(3).toString("hex");
let adminId = ""; let slug = "";

test.beforeAll(async () => {
  adminId = await admin.person("admin@example.com", { admin: true });
  slug = await admin.knowledgeBase(`People ${uniq()}`, [{ purpose: "Seed", command: "echo hi > a.txt" }]);
});

const asAdmin = (page: import("@playwright/test").Page, to = "/manage/people") => signIn(page, "admin@example.com", "Google", to);
const row = (page: import("@playwright/test").Page, text: string) => page.locator("tbody tr", { hasText: text });
const userByEmail = async (email: string) => ((await admin.call("GET", "/admin/users")) as any[]).find((u) => u.email === email);

test("adds a person through the dialog and lists them as not signed in yet", async ({ page, browser }) => {
  const email = `new-${uniq()}@example.com`;
  await asAdmin(page);
  await page.getByRole("button", { name: "Add person" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("dialog").getByRole("button", { name: "Add person" }).click();
  await expect(page).toHaveURL(/\/manage\/people\/[^/]+$/);
  await expect(page.getByRole("heading", { name: email })).toBeVisible();
  await page.goto("/manage/people");
  await expect(row(page, email)).toContainText("Not signed in yet");
  expect((await userByEmail(email)).admin).toBe(false);
});

test("makes and unmakes an administrator", async ({ page }) => {
  const email = `adm-${uniq()}@example.com`;
  const id = await admin.person(email);
  await asAdmin(page, `/manage/people/${id}`);
  const sw = page.getByRole("switch", { name: "Administrator" });
  await sw.click();
  await expect.poll(async () => (await userByEmail(email)).admin).toBe(true);
  await sw.click();
  await expect.poll(async () => (await userByEmail(email)).admin).toBe(false);
});

test("changes access per knowledge base and it takes effect", async ({ page, browser }) => {
  const email = `acc-${uniq()}@example.com`;
  const id = await admin.person(email);
  await asAdmin(page, `/manage/people/${id}`);
  const choose = async (name: string) => { await page.getByRole("combobox", { name: `Access to ${slug}` }).click(); await page.getByRole("option", { name, exact: true }).click(); };
  const level = async () => ((await admin.call("GET", `/knowledge-bases/${slug}/grants`)) as any[]).find((g) => g.user_id === id)?.level ?? "none";
  await choose("Read");
  await expect.poll(level).toBe("read");
  await choose("Read & write");
  await expect.poll(level).toBe("write");
  await page.reload();
  await expect(page.getByRole("combobox", { name: `Access to ${slug}` })).toContainText("Read & write");
  await choose("No access");
  await expect.poll(level).toBe("none");
});

test("disables a person: listed and greyed, their open browser is stopped; enables again", async ({ page, browser }) => {
  const email = "ben@example.com";
  const id = await admin.person(email);
  const ctx = await browser.newContext(); const benPage = await ctx.newPage();
  await signIn(benPage, email);
  await expect(benPage.getByRole("link", { name: /Customers|People/ }).first()).toBeVisible({ timeout: 15_000 }).catch(() => undefined);
  try {
    await asAdmin(page, `/manage/people/${id}`);
    await page.getByRole("button", { name: `Disable ${email}` }).click();
    await expect(page.getByTestId("status")).toHaveText("Disabled");
    await page.goto("/manage/people");
    await expect(row(page, email)).toContainText("Disabled");
    await expect(row(page, email)).toHaveClass(/opacity/);
    await benPage.goto("/");
    await expect(benPage).not.toHaveURL(/\/k\//);
    await expect(benPage.getByText("Administration")).toHaveCount(0);
    await page.goto(`/manage/people/${id}`);
    await page.getByRole("button", { name: `Enable ${email}` }).click();
    await expect(page.getByTestId("status")).toHaveText("Active");
  } finally { await admin.call("PATCH", `/admin/users/${id}`, { disabled: false }); await ctx.close(); }
});

test("a person's page shows no connected apps when none are connected, and no tokens", async ({ page }) => {
  // Connecting an app needs the whole OAuth dance (see oauth.stack.spec.ts); only the empty state is covered here.
  const email = `app-${uniq()}@example.com`;
  const id = await admin.person(email);
  await asAdmin(page, `/manage/people/${id}`);
  await expect(page.getByLabel("Connected apps")).toContainText("No apps are connected.");
  await expect(page.getByRole("button", { name: "New token" })).toHaveCount(0);
  await expect(page.getByText("Not signed in yet").or(page.getByText("has not signed in yet"))).toBeVisible();
});

test("creates a machine account: the token is shown once and never on its page; new token and revoke", async ({ page }) => {
  const name = `bot-${uniq()}`;
  await asAdmin(page);
  await page.getByRole("button", { name: "Add machine account" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("What it's for").fill("Writes a digest");
  await page.getByRole("combobox", { name: `Access to ${slug}` }).click();
  await page.getByRole("option", { name: "Read", exact: true }).click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const token = (await page.getByTestId("token").textContent())!.trim();
  expect(token.length).toBeGreaterThan(10);
  await expect(page.getByRole("dialog")).toContainText("only time");
  // the token really works, with the access chosen
  const bot = new Admin(token);
  expect(((await bot.call("GET", "/knowledge-bases")) as any[]).find((k) => k.slug === slug)?.grant).toBe("read");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(row(page, name)).toContainText("Machine");
  await row(page, name).getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText(token)).toHaveCount(0);
  await expect(page.getByLabel("Tokens")).toBeVisible();
  await expect(page.getByLabel("Connected apps")).toHaveCount(0);
  // new token, then revoke it
  await page.getByRole("button", { name: "New token" }).click();
  await page.getByLabel("Label").fill("second");
  await page.getByRole("button", { name: "Create token" }).click();
  const second = (await page.getByTestId("token").textContent())!.trim();
  expect(second).not.toBe(token);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(second)).toHaveCount(0);
  await page.getByTestId("token-second").getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByTestId("token-second")).toContainText("Revoked");
  await expect(new Admin(second).call("GET", "/knowledge-bases")).rejects.toThrow(/401|403/);
});

test("refuses to disable the last administrator, with the server's message", async ({ page }) => {
  const users = (await admin.call("GET", "/admin/users")) as any[];
  const others = users.filter((u) => u.admin && !u.disabled && u.id !== adminId);
  test.skip(others.length > 0, "other administrators exist on the shared server, so the last-administrator rule cannot be reached");
  await asAdmin(page, `/manage/people/${adminId}`);
  await page.getByRole("button", { name: "Disable admin@example.com" }).click();
  await expect(page.getByTestId("status")).toHaveText("Active");
  await expect(page.locator("[data-sonner-toast]")).toBeVisible();
});

test("someone who is not an administrator cannot open the people pages", async ({ page }) => {
  await admin.person("chris@example.com");
  await signIn(page, "chris@example.com", "Google", "/manage/people");
  await expect(page.getByRole("heading", { name: "People" })).toHaveCount(0);
  await expect(page.getByText("Administration")).toHaveCount(0);
});
