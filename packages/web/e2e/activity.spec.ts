import { expect, test } from "@playwright/test";
import { Admin, signIn } from "./support";
import { machine } from "./support-sessions";

const admin = new Admin();
let slug = ""; let kbName = ""; let sessionId = ""; let botName = "";
const longCommand = `echo ${"abcdefghij".repeat(30)} > long-${Math.random().toString(36).slice(2, 8)}.md`;

test.beforeAll(async () => {
  await admin.person("admin@example.com", { admin: true });
  kbName = `Activity ${Math.random().toString(36).slice(2, 6)}`;
  slug = await admin.knowledgeBase(kbName, [{ purpose: "Seed", command: "echo seed > seed.md" }]);
  const bot = await machine(admin, slug); botName = bot.name;
  const s = await bot.api.open(slug, "Write a long line"); sessionId = s.id;
  await bot.api.exec(s.id, longCommand);
  await bot.api.exec(s.id, "cat missing-file.md");
  await bot.api.close(s.id);
});

async function openActivity(page: import("@playwright/test").Page) {
  await signIn(page, "admin@example.com", "Google", "/manage/activity");
  await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
  await page.getByRole("combobox", { name: "Knowledge base" }).click();
  await page.getByRole("option", { name: kbName, exact: true }).click();
}
const kinds = (page: import("@playwright/test").Page) => page.locator("tbody tr[data-kind]").evaluateAll((rs) => rs.map((r) => r.getAttribute("data-kind")));

test("Activity shows commands in full, newest first, and a session id links to its page", async ({ page }) => {
  await openActivity(page);
  const cmd = page.getByTestId("cmd").filter({ hasText: longCommand });
  await expect(cmd).toBeVisible();
  expect(await cmd.innerText()).toBe(longCommand); // not cut
  await expect(cmd).toHaveCSS("font-family", /mono/i);
  const rows = await kinds(page);
  expect(["commit", "session-closed"]).toContain(rows[0]); // the newest of this knowledge base: the session just closed
  expect(rows).toEqual(expect.arrayContaining(["session-opened", "command", "commit"]));
  expect(rows.lastIndexOf("session-opened")).toBeGreaterThan(rows.indexOf("command")); // newest first
  await expect(page.getByTestId("pager-range")).toContainText("Newest first");
  await page.getByTestId("session-link").filter({ hasText: sessionId }).first().click();
  await expect(page).toHaveURL(new RegExp(`/my/sessions/${sessionId}$`));
  await expect(page.getByRole("heading", { name: "Write a long line" })).toBeVisible();
});

test("the kind toggle narrows the log: sessions, commits, sign-ins, backups", async ({ page }) => {
  await openActivity(page);
  const group = page.getByRole("group", { name: "Kind" });
  await group.getByRole("button", { name: "Commits" }).click();
  await expect.poll(async () => new Set(await kinds(page)).size).toBe(1);
  expect((await kinds(page))[0]).toBe("commit");
  await group.getByRole("button", { name: "Sessions" }).click();
  await expect.poll(async () => (await kinds(page)).includes("command")).toBe(true);
  expect((await kinds(page)).every((k) => /session|command/.test(k!))).toBe(true);
  await group.getByRole("button", { name: "Sign-ins" }).click();
  await expect(page.getByText("Nothing matches.")).toBeVisible(); // no sign-ins name this knowledge base
  await group.getByRole("button", { name: "Backups" }).click();
  await expect(page.getByText("Nothing matches.")).toBeVisible();
});

test("sign-ins, including a refused one, show who, how and from where; person and date filters apply", async ({ page, browser }) => {
  const ctx = await browser.newContext(); const other = await ctx.newPage();
  await signIn(other, "nobody@example.com");
  await expect(other.getByRole("heading", { name: "You can't sign in yet" })).toBeVisible();
  await ctx.close();
  await signIn(page, "admin@example.com", "Google", "/manage/activity");
  const group = page.getByRole("group", { name: "Kind" });
  await group.getByRole("button", { name: "Sign-ins" }).click();
  await page.getByLabel("Person").fill("nobody@");
  const refused = page.locator('tbody tr[data-kind="sign-in-refused"]').first();
  await expect(refused).toBeVisible();
  await expect(refused).toContainText("nobody@example.com");
  await expect(refused).toContainText("Sign-in refused");
  expect((await kinds(page)).every((k) => /^sign-in/.test(k!))).toBe(true);
  await page.getByLabel("Person").fill("no-such-person-xyz");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.getByLabel("Person").fill("nobody@");
  await expect(refused).toBeVisible();
  // a date range in the future has nothing
  await page.getByLabel("From date").fill("2099-01-01");
  await expect(page.getByText("Nothing matches.")).toBeVisible();
  await page.getByLabel("From date").fill("");
  await expect(refused).toBeVisible();
});

test("the machine account's own name filters its rows", async ({ page }) => {
  await openActivity(page);
  await page.getByLabel("Person").fill(botName);
  await expect(page.getByTestId("cmd").filter({ hasText: longCommand })).toBeVisible();
});
