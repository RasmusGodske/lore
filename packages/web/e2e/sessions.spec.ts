import { expect, test } from "@playwright/test";
import { Admin, signIn } from "./support";
import { AppApi, connectApp, machine } from "./support-sessions";

const admin = new Admin();
const person = "chris@example.com";
let slug = ""; let bulk = ""; let kbName = ""; let bulkName = "";
let app: AppApi; let bot: Awaited<ReturnType<typeof machine>>;
let openId = ""; let committedId = ""; let sideId = ""; let botSession = ""; let branch = "";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const chris = await admin.person(person);
  const adminId = await admin.person("admin@example.com", { admin: true });
  void adminId;
  const tag = Math.random().toString(36).slice(2, 6);
  kbName = `Sessions ${tag}`;
  slug = await admin.knowledgeBase(kbName, [{ purpose: "Seed", command: "echo seed > seed.md" }]);
  await admin.grant(slug, chris, "write");
  bulkName = `Bulk ${tag}`;
  bulk = await admin.knowledgeBase(bulkName, [{ purpose: "Seed", command: "echo seed > seed.md" }]);
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  app = await connectApp(page, person, "Test Claude");
  await ctx.close();

  // a session that committed, one kept on a side branch (two sessions change the same file), and one still open
  const a = await app.open(slug, "Fix typos in the contract summary"); committedId = a.id;
  await app.exec(a.id, "echo typo-fixed > contract.md"); await app.close(a.id);
  const c1 = await app.open(slug, "Update the index after the call"); const c2 = await app.open(slug, "Rewrite the index at the same time"); sideId = c2.id;
  await app.exec(c1.id, "echo one > index.md"); await app.exec(c2.id, "echo two > index.md");
  await app.close(c1.id);
  const closed = await app.close(c2.id);
  branch = closed.unmerged_branch;
  const o = await app.open(slug, "Draft onboarding notes"); openId = o.id;
  await app.exec(o.id, "echo first > notes.md");
  await app.exec(o.id, "echo second line of output; echo to-stderr 1>&2; cat notes.md");

  // many sessions from a machine account, for pagination and the person filter
  bot = await machine(admin, bulk);
  for (let i = 0; i < 27; i++) { const s = await bot.api.open(bulk, `Bulk read ${i}`); botSession = s.id; await bot.api.close(s.id); }
});

test("My sessions lists the person's own sessions with what became of their changes, and warns about the side branch", async ({ page }) => {
  expect(branch).toMatch(/^unmerged\//);
  await signIn(page, person, "Google", "/my/sessions");
  await expect(page.getByRole("heading", { name: "My sessions" })).toBeVisible();
  const alert = page.getByTestId("side-branch-alert").filter({ hasText: branch });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(`branch=${branch}`);
  await page.getByRole("combobox", { name: "Knowledge base" }).click();
  await page.getByRole("option", { name: kbName, exact: true }).click();
  const row = (id: string) => page.locator(`[data-session="${id}"]`);
  await expect(row(openId)).toContainText("On close");
  await expect(row(committedId)).toContainText("Committed");
  await expect(row(sideId)).toContainText("Kept on side branch");
  await expect(row(openId)).toContainText("via Test Claude");
  // open / closed
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: "Open" }).click();
  await expect(row(openId)).toBeVisible();
  await expect(row(committedId)).toHaveCount(0);
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: "Closed" }).click();
  await expect(row(committedId)).toBeVisible();
  await expect(row(openId)).toHaveCount(0);
  await page.getByRole("group", { name: "Status" }).getByRole("button", { name: "All" }).click();
  await expect(row(openId)).toBeVisible();
  // newest first: the open session was opened last
  const ids = await page.locator("[data-session]").evaluateAll((els) => els.map((e) => e.getAttribute("data-session")));
  expect(ids.indexOf(openId)).toBeLessThan(ids.indexOf(committedId));
});

test("one session: purpose, status, events newest first, output on demand, updates while open, no close button", async ({ page }) => {
  await signIn(page, person, "Google", `/my/sessions/${openId}`);
  await expect(page.getByRole("heading", { name: "Draft onboarding notes" })).toBeVisible();
  await expect(page.getByTestId("status")).toHaveText("Open");
  await expect(page.getByText("via Test Claude").or(page.getByText("with Test Claude"))).toBeVisible();
  await expect(page.getByText(/Closes if idle/)).toBeVisible();
  await expect(page.getByRole("button", { name: /close/i })).toHaveCount(0);
  const cmds = page.getByTestId("cmd");
  await expect(cmds.first()).toContainText("second line of output");
  await expect(cmds.nth(1)).toContainText("echo first > notes.md");
  // output on demand
  await expect(page.getByTestId("output")).toHaveCount(0);
  await page.getByRole("button", { name: "Show output" }).first().click();
  await expect(page.getByTestId("output")).toContainText("second line of output");
  await expect(page.getByTestId("output")).toContainText("to-stderr");
  // a new command appears by itself
  await app.exec(openId, "echo appeared-later");
  await expect(cmds.first()).toContainText("appeared-later", { timeout: 10_000 });
  // closing it elsewhere is noticed
  await app.close(openId);
  await expect(page.getByTestId("status")).toHaveText("Closed", { timeout: 10_000 });
  await expect(page.getByTestId("commit")).toBeVisible();
});

test("a session kept on a side branch says so at the top of its page", async ({ page }) => {
  await signIn(page, person, "Google", `/my/sessions/${sideId}`);
  await expect(page.getByTestId("side-branch-alert")).toContainText(branch);
  await expect(page.getByTestId("changes-text")).toContainText(branch);
});

test("a person cannot open someone else's session", async ({ page }) => {
  await signIn(page, person, "Google", `/my/sessions/${botSession}`);
  await expect(page.getByText(/no such session/)).toBeVisible();
});

test("All sessions: filters by person and knowledge base, pages through them, and opens the same session page", async ({ page }) => {
  await signIn(page, "admin@example.com", "Google", "/manage/sessions");
  await expect(page.getByRole("heading", { name: "All sessions" })).toBeVisible();
  const kb = page.getByRole("combobox", { name: "Knowledge base" });
  await kb.click(); await page.getByRole("option", { name: bulkName, exact: true }).click();
  await expect(page.getByTestId("pager-range")).toContainText(/1–25 of \d+/);
  const total = Number(/of (\d+)/.exec(await page.getByTestId("pager-range").innerText())![1]);
  expect(total).toBeGreaterThanOrEqual(27);
  await expect(page.locator("[data-session]")).toHaveCount(25);
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByTestId("pager-range")).toContainText("26–");
  await expect(page.getByRole("button", { name: "Previous" })).toBeEnabled();
  // person filter: nobody by that name has sessions here
  await page.getByRole("button", { name: "Previous" }).click();
  await page.getByLabel("Person").fill("nobody-by-that-name-xyz");
  await expect(page.getByText("No sessions match.")).toBeVisible();
  await page.getByLabel("Person").fill("");
  await expect(page.locator("[data-session]")).toHaveCount(25);
  // date: a day in the future matches nothing
  await page.getByLabel("From date").fill("2099-01-01");
  await expect(page.getByText("No sessions match.")).toBeVisible();
  await page.getByLabel("From date").fill("");
  // one session as the administrator sees it
  await page.getByLabel("Person").fill(person.split("@")[0]);
  await kb.click(); await page.getByRole("option", { name: kbName, exact: true }).click();
  await page.locator(`[data-session="${committedId}"] a`).first().click();
  await expect(page.getByRole("heading", { name: "Fix typos in the contract summary" })).toBeVisible();
  await expect(page.getByText(`Opened by ${person}`)).toBeVisible();
  await expect(page.getByRole("navigation", { name: "breadcrumb" }).getByRole("link", { name: "All sessions" })).toBeVisible();
  await expect(page.getByText(/Closes if idle/)).toHaveCount(0);
});
