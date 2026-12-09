import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Admin, signIn } from "./support";

const admin = new Admin();
const uniq = () => randomBytes(3).toString("hex");
const adminEmail = "admin@example.com";

test.beforeAll(async () => { await admin.person(adminEmail, { admin: true }); });

test("creates a knowledge base through the dialog: the slug follows the name until edited", async ({ page }) => {
  const word = `Orchid${uniq()}`;
  await signIn(page, adminEmail, "Google", "/manage/knowledge-bases");
  await page.getByRole("button", { name: "New knowledge base" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(`${word} Notes`);
  await expect(dialog.getByLabel("Slug")).toHaveValue(`${word.toLowerCase()}-notes`);
  await dialog.getByLabel("Slug").fill(`${word.toLowerCase()}-x`);
  await dialog.getByLabel("Name").fill(`${word} Other`); // an edited slug stays
  await expect(dialog.getByLabel("Slug")).toHaveValue(`${word.toLowerCase()}-x`);
  await dialog.getByLabel("Description").fill("Made in a test");
  await dialog.getByRole("button", { name: "Create knowledge base" }).click();
  await expect(page).toHaveURL(new RegExp(`/manage/knowledge-bases/${word.toLowerCase()}-x$`));
  await expect(page.getByRole("heading", { name: `${word} Other` })).toBeVisible();
  await expect(page.getByLabel("Slug")).toHaveAttribute("readonly", "");
  await admin.call("POST", `/knowledge-bases/${word.toLowerCase()}-x/archive`);
  await admin.call("DELETE", `/knowledge-bases/${word.toLowerCase()}-x?confirm=${word.toLowerCase()}-x`);
});

test("edits, shares, archives and deletes a knowledge base", async ({ page }) => {
  const slug = `ui-${uniq()}`;
  const ana = `ana@example.com`;
  const anaId = await admin.person(ana);
  await admin.call("POST", "/knowledge-bases", { name: `Edit ${slug}`, slug, description: "First" });
  await signIn(page, adminEmail, "Google", `/manage/knowledge-bases/${slug}`);

  // edit the description
  await page.getByLabel("Description (markdown)").fill("Second **version**");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByLabel("Preview").locator("strong")).toHaveText("version");
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved")).toBeVisible();
  expect(((await admin.call("GET", "/knowledge-bases")) as any[]).find((k) => k.slug === slug).description).toBe("Second **version**");

  // give access, change it, remove it
  await page.getByLabel("Person to add").click();
  await page.getByRole("option", { name: ana }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const row = page.getByRole("row", { name: new RegExp(ana) });
  await expect(row).toBeVisible();
  const level = async () => ((await admin.call("GET", `/knowledge-bases/${slug}/grants`)) as any[]).find((g) => g.user_id === anaId)?.level;
  expect(await level()).toBe("read");
  await row.getByRole("combobox").click();
  await page.getByRole("option", { name: "Read & write" }).click();
  await expect.poll(level).toBe("write");
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(row).toHaveCount(0);
  expect(await level()).toBeUndefined();

  // archive, then delete only with the slug typed exactly
  await expect(page.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0); // not before archiving
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByText("Archived", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const dlg = page.getByRole("alertdialog");
  await expect(dlg.getByText("Backups already in the bucket are not touched")).toBeVisible();
  const confirm = dlg.getByRole("button", { name: "Delete knowledge base" });
  await expect(confirm).toBeDisabled();
  await dlg.getByLabel(/Type/).fill(slug.slice(0, -1));
  await expect(confirm).toBeDisabled();
  await dlg.getByLabel(/Type/).fill(slug);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page).toHaveURL(/\/manage\/knowledge-bases$/);
  expect(((await admin.call("GET", "/knowledge-bases")) as any[]).some((k) => k.slug === slug)).toBe(false);
});

test("lists archived knowledge bases under their own heading", async ({ page }) => {
  const slug = `ui-${uniq()}`;
  await admin.call("POST", "/knowledge-bases", { name: `Old ${slug}`, slug, description: "" });
  await admin.call("POST", `/knowledge-bases/${slug}/archive`);
  await signIn(page, adminEmail, "Google", "/manage/knowledge-bases");
  const archived = page.getByRole("region", { name: "Archived" });
  await expect(archived.getByRole("link", { name: `Old ${slug}` })).toBeVisible();
  await expect(page.getByRole("region", { name: "Knowledge bases" }).getByRole("link", { name: `Old ${slug}` })).toHaveCount(0);
  await admin.call("DELETE", `/knowledge-bases/${slug}?confirm=${slug}`);
});

test("shows a commit kept on a side branch as needing attention", async ({ page }) => {
  const slug = `ui-${uniq()}`;
  await admin.call("POST", "/knowledge-bases", { name: `Clash ${slug}`, slug, description: "" });
  const m = await admin.call("POST", "/admin/users/machines", { name: `ui-${uniq()}` });
  await admin.call("PUT", `/knowledge-bases/${slug}/grants/${m.user.id}`, { level: "write" });
  const w = new Admin(m.token.token);
  const open = async (purpose: string) => (await w.call("POST", "/sessions", { knowledge_base: slug, purpose })).id as string;
  const edit = (id: string, text: string) => w.call("POST", `/sessions/${id}/exec`, { command: `echo ${text} > clash.md` });
  const a = await open("First writer"); const b = await open("Second writer");
  await edit(a, "one"); await edit(b, "two");
  expect((await w.call("DELETE", `/sessions/${a}`)).changes).toBe("committed");
  const closed = await w.call("DELETE", `/sessions/${b}`);
  expect(closed.changes).toBe("unmerged");
  await signIn(page, adminEmail, "Google", `/manage/knowledge-bases/${slug}`);
  const box = page.getByTestId("attention");
  await expect(box.getByText("Changes needing attention")).toBeVisible();
  await expect(box.getByRole("link", { name: b })).toHaveAttribute("href", `/my/sessions/${b}`);
  await expect(box.getByText("Second writer")).toBeVisible();
});

test("a person who is not an administrator gets no administration", async ({ page }) => {
  await admin.person("ben@example.com");
  await signIn(page, "ben@example.com", "Google", "/manage/knowledge-bases");
  await expect(page.getByRole("button", { name: "New knowledge base" })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/manage\//);
});
