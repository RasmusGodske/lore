import { expect, test } from "@playwright/test";
import { Admin, signIn } from "./support";

const admin = new Admin();
let slug = ""; let benId = "";

const acme = `printf -- '---\\ntitle: Acme\\ntype: Customer\\ntags: [enterprise, nordics]\\nowner:\\n  name: Ana\\n---\\n# Acme\\n\\nSee the [roadmap](../product/roadmap.md) and [Globex](globex.md).\\n\\n\`\`\`\\ncode block\\n\`\`\`\\n\\n<script>alert(1)</script>\\n' > customers/acme.md`;

test.beforeAll(async () => {
  benId = await admin.person("ben@example.com");
  slug = await admin.knowledgeBase("Customers", [
    { purpose: "Add Acme and the roadmap", command: `mkdir -p customers product && ${acme} && printf 'Roadmap\\n' > product/roadmap.md && printf -- '---\\ntitle: Globex\\n---\\nGlobex text\\n' > customers/globex.md && echo plain > notes.txt` },
    { purpose: "Acme grew", command: `sed -i 's/See the/Acme grew. See the/' customers/acme.md` },
  ]);
  await admin.grant(slug, benId, "read");
});

test("signs in with either provider and lands in the knowledge base the person can read", async ({ page }) => {
  await page.goto("/signin");
  await expect(page.getByRole("link", { name: "Continue with Google" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue with Authentik" })).toBeVisible();
  await signIn(page, "ben@example.com", "Authentik");
  await expect(page).toHaveURL(new RegExp(`/k/`));
  await expect(page.getByRole("link", { name: /Customers/ }).first()).toBeVisible();
  await expect(page.getByText("Administration")).toHaveCount(0); // not an administrator: no administration
});

test("turns away someone who is not on the list, and says nothing about the server", async ({ page }) => {
  await signIn(page, "nobody@example.com");
  await expect(page.getByRole("heading", { name: "You can't sign in yet" })).toBeVisible();
  await expect(page.getByText("nobody@example.com")).toBeVisible();
  await expect(page.getByText("Knowledge bases")).toHaveCount(0);
});

test("lists folders first, remembers list or cards per browser, and opens a folder with a breadcrumb", async ({ page }) => {
  await signIn(page, "ben@example.com", "Google", `/k/${slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(0);
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toContainText("customers");
  await expect(rows.nth(1)).toContainText("product");
  await expect(rows.last()).toContainText("notes.txt");
  await expect(rows.first()).toContainText(/just now|ago/);
  await page.getByLabel("Card view").click();
  await expect(page.locator("table")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("table")).toHaveCount(0); // the choice stayed
  await expect(page.getByRole("main").getByRole("link", { name: /customers/ })).toBeVisible();
  await page.getByLabel("List view").click();
  await page.locator("tbody").getByRole("link", { name: "customers" }).click();
  await expect(page.getByRole("navigation", { name: "breadcrumb" })).toContainText("customers");
  await expect(page.locator("tbody tr")).toHaveCount(2);
});

test("reads a document: front matter, rendered markdown, links that stay inside, no raw HTML", async ({ page }) => {
  await signIn(page, "ben@example.com", "Google", `/k/${slug}/file/customers/acme.md`);
  const fm = page.getByLabel("Front matter");
  await expect(fm).toContainText("title");
  await expect(fm).toContainText("Acme");
  await expect(fm.getByText("enterprise")).toBeVisible(); // lists as badges
  await expect(fm).toContainText("Ana");                  // nested values as plain text
  await expect(page.getByRole("article")).toContainText("Acme grew. See the");
  await expect(page.locator("pre code")).toContainText("code block");
  await expect(page.locator("article script")).toHaveCount(0);
  await expect(page.getByRole("article")).toContainText("<script>alert(1)</script>"); // shown as text
  await page.getByRole("link", { name: "Globex" }).click();
  await expect(page).toHaveURL(new RegExp(`/k/${slug}/file/customers/globex.md`));
  await expect(page.getByRole("article")).toContainText("Globex text");
  await page.goBack();
  await page.getByRole("link", { name: "roadmap" }).click();
  await expect(page).toHaveURL(new RegExp(`/k/${slug}/file/product/roadmap.md`));
  await expect(page.getByLabel("Front matter")).toHaveCount(0); // none in this file
});

test("shows a file's history with who and why, what each commit changed, and an old version read only", async ({ page }) => {
  await signIn(page, "ben@example.com", "Google", `/k/${slug}/file/customers/acme.md`);
  await page.getByRole("link", { name: "History" }).click();
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Acme grew");
  await expect(rows.last()).toContainText("Add Acme and the roadmap");
  await expect(rows.first()).toContainText("@lore.invalid"); // the committer's email
  const diff = page.getByRole("table", { name: "Changes" });
  await expect(diff.getByLabel("added").first()).toBeVisible();
  await expect(diff.getByLabel("removed").first()).toBeVisible();
  await expect(diff).toContainText("Acme grew. See the");
  await rows.last().getByRole("link", { name: "Open this version" }).click();
  await expect(page.getByText("This is an old version, read only.")).toBeVisible();
  await expect(page.getByRole("article")).not.toContainText("Acme grew");
  await page.getByRole("link", { name: "Show the current version" }).click();
  await expect(page.getByRole("article")).toContainText("Acme grew");
});

test("shows nothing of a knowledge base the person has no grant on", async ({ page }) => {
  const other = await admin.knowledgeBase("Secret plans", [{ purpose: "x", command: "echo x > x.md" }]);
  await signIn(page, "ben@example.com", "Google", `/k/${other}`);
  await expect(page.getByText("There is nothing at this path.")).toBeVisible();
  await expect(page.getByText("Secret plans")).toHaveCount(0);
});

test("frames the document on a quiet page, an old version distinctly, at desktop and phone width", async ({ page }) => {
  const frame = page.getByLabel("Document", { exact: true });
  const frameFacts = () => frame.evaluate((el) => {
    const cs = getComputedStyle(el); const page = getComputedStyle(el.parentElement!.parentElement!);
    return { border: parseFloat(cs.borderTopWidth), radius: parseFloat(cs.borderTopLeftRadius), padding: parseFloat(getComputedStyle(el.lastElementChild!).paddingLeft), bg: cs.backgroundColor, pageBg: page.backgroundColor, overflow: document.documentElement.scrollWidth > window.innerWidth };
  });
  await signIn(page, "ben@example.com", "Google", `/k/${slug}/file/customers/acme.md`);
  await expect(frame.getByLabel("Front matter")).toBeVisible();
  await expect(frame.getByRole("article")).toContainText("Acme grew");
  const normalBorder = await frame.evaluate((el) => getComputedStyle(el).borderTopColor);
  let f = await frameFacts();
  expect(f.border).toBeGreaterThan(0); expect(f.radius).toBeGreaterThan(0); expect(f.padding).toBeGreaterThanOrEqual(16);
  expect(f.bg).not.toEqual(f.pageBg); // a sheet on a page of another colour
  expect(f.overflow).toBe(false);
  await page.setViewportSize({ width: 390, height: 780 });
  f = await frameFacts();
  expect(f.border).toBeGreaterThan(0); expect(f.overflow).toBe(false);
  await expect(frame).toBeInViewport({ ratio: 0.9 }); // not pushed off the side
  // an old version is the same sheet with its own colour and the banner inside it
  await page.goto(`/k/${slug}/history/customers/acme.md`);
  await page.locator("tbody tr").last().getByRole("link", { name: "Open this version" }).click();
  await expect(frame.getByText("This is an old version, read only.")).toBeVisible();
  expect(await frame.evaluate((el) => getComputedStyle(el).borderTopColor)).not.toEqual(normalBorder);
  expect((await frameFacts()).overflow).toBe(false);
});

test("centres the document frame in the main area on a wide screen, an old version too", async ({ page }) => {
  const frame = page.getByLabel("Document", { exact: true });
  const gaps = () => frame.evaluate((el) => {
    const main = el.closest("main")!.getBoundingClientRect(); const f = el.getBoundingClientRect();
    return { left: f.left - main.left, right: main.right - f.right, width: f.width };
  });
  await page.setViewportSize({ width: 2460, height: 1100 });
  await signIn(page, "ben@example.com", "Google", `/k/${slug}/file/customers/acme.md`);
  await expect(frame.getByRole("article")).toBeVisible();
  let g = await gaps();
  expect(Math.abs(g.left - g.right)).toBeLessThan(2);
  expect(g.left).toBeGreaterThan(200); // really a sheet in the middle, not stretched across
  expect(g.width).toBeLessThanOrEqual(768);
  await page.goto(`/k/${slug}/history/customers/acme.md`);
  await page.locator("tbody tr").last().getByRole("link", { name: "Open this version" }).click();
  await expect(frame.getByText("This is an old version, read only.")).toBeVisible();
  g = await gaps();
  expect(Math.abs(g.left - g.right)).toBeLessThan(2);
  await page.setViewportSize({ width: 390, height: 780 });
  g = await gaps();
  expect(g.left).toBeLessThan(24); expect(Math.abs(g.left - g.right)).toBeLessThan(2); // and fills a phone
});
