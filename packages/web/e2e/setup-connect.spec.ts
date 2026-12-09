import { expect, test } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Admin, base, signIn } from "./support";
import { REDIRECT, startAuthorization } from "./support-sessions";

// ---- Connect: the consent screen, on the shared stack

const admin = new Admin();
let kbSlug = "";
let kbName = "";

test.describe("connecting an app", () => {
  test.beforeAll(async () => {
    const id = await admin.person("chris@example.com");
    kbName = `Connect ${Math.random().toString(36).slice(2, 6)}`;
    kbSlug = await admin.knowledgeBase(kbName, [{ purpose: "Seed", command: "echo seed > seed.md" }]);
    await admin.grant(kbSlug, id, "read");
  });

  async function request(page: import("@playwright/test").Page, app: string) {
    await signIn(page, "chris@example.com");
    await page.waitForURL((u) => !/\/dex\/|\/auth\//.test(u.pathname));
    const a = await startAuthorization(page.request, app);
    await page.route(`${REDIRECT}**`, (r) => r.fulfill({ status: 200, contentType: "text/plain", body: "the app" }));
    return a.requestId;
  }

  test("shows the app, who is signing in and what it can reach; Allow sends the person back with a code", async ({ page }) => {
    const id = await request(page, "Test Claude");
    await page.goto(`/connect?request=${id}`);
    await expect(page.getByTestId("connect-title")).toHaveText("Test Claude wants to use lore as you");
    await expect(page.getByTestId("connect-person")).toHaveText("chris@example.com");
    await expect(page.getByText("Signed in with Google")).toBeVisible();
    await expect(page.getByTestId("connect-access")).toContainText(kbName);
    await expect(page.getByTestId("connect-access").locator("div", { hasText: kbName }).first()).toContainText("Read");
    await expect(page.getByText("You'll go back to the app after this.")).toBeVisible();
    await page.getByRole("button", { name: "Allow" }).click();
    await page.waitForURL(`${REDIRECT}**`);
    expect(new URL(page.url()).searchParams.get("code")).toBeTruthy();
    // answered once: the request is gone
    await page.goto(`/connect?request=${id}`);
    await expect(page.getByTestId("request-gone")).toBeVisible();
  });

  test("Cancel sends the person back with a refusal and no code", async ({ page }) => {
    const id = await request(page, "Other App");
    await page.goto(`/connect?request=${id}`);
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.waitForURL(`${REDIRECT}**`);
    const u = new URL(page.url());
    expect(u.searchParams.get("code")).toBeNull();
    expect(u.searchParams.get("error")).toBe("access_denied");
  });

  test("an unknown or expired request says so", async ({ page }) => {
    await signIn(page, "chris@example.com");
    await page.waitForURL((u) => !/\/dex\/|\/auth\//.test(u.pathname));
    await page.goto("/connect?request=doesnotexist");
    await expect(page.getByRole("heading", { name: "This request has expired" })).toBeVisible();
    await page.goto("/connect");
    await expect(page.getByRole("heading", { name: "This request has expired" })).toBeVisible();
  });
});

// ---- Setup: a throwaway server with no administrator, serving this build of the UI

const PORT = 8591;
const dist = "/home/agent/src/lore/packages/server/dist/main.js";
const webDir = path.resolve(process.cwd(), "dist");

test.describe("first start", () => {
  test.use({ baseURL: `http://localhost:${PORT}` });
  let server: ChildProcess | undefined; let code = ""; let data = "";
  test.skip(!fs.existsSync(dist) || !fs.existsSync(path.join(webDir, "index.html")), "needs the server built, and `vite build` of the UI");

  test.beforeAll(async () => {
    data = fs.mkdtempSync(path.join(os.tmpdir(), "lore-ui-setup-"));
    let log = "";
    server = spawn("node", [dist], { env: {
      PATH: process.env.PATH, NODE_OPTIONS: "--disable-warning=ExperimentalWarning",
      LORE_DATA_DIR: data, LORE_PORT: String(PORT), LORE_DOCKER_SOCKET: "/nonexistent.sock", LORE_SEED_DIR: "/nonexistent", LORE_SECRET_KEY: "test-key", LORE_WEB_DIR: webDir,
      LORE_SIGNIN_METHODS: JSON.stringify([{ id: "google", kind: "google", name: "Google", issuer: "http://localhost:5556/dex", client_id: "lore", client_secret: "lore-dev-client-secret" }]),
    } });
    server.stdout!.on("data", (b) => { log += b; }); server.stderr!.on("data", (b) => { log += b; });
    for (let i = 0; i < 150 && !/lore-server listening/.test(log); i++) await new Promise((r) => setTimeout(r, 100));
    code = /Setup code: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(log)?.[1] ?? "";
    expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  });
  test.afterAll(() => { server?.kill(); if (data) fs.rmSync(data, { recursive: true, force: true }); });

  test("a wrong code is refused; the right one opens step 2; the wrong person signing in saves nothing; the right one finishes setup for good", async ({ page }) => {
    await page.goto("/setup");
    await expect(page.getByRole("heading", { name: "Enter the setup code" })).toBeVisible();
    await expect(page.getByLabel("Your email")).toBeDisabled();
    const type = async (c: string) => { await page.getByTestId("pin-0").click(); await page.keyboard.type(c.replace("-", "")); };
    await type("AAAA-AAAA");
    await expect(page.getByTestId("setup-error")).toContainText("not the setup code");
    await expect(page.getByLabel("Your email")).toBeDisabled();
    await type(code.toLowerCase()); // typing is case-insensitive
    await expect(page.getByLabel("Your email")).toBeEnabled();
    await expect(page.getByRole("radio", { name: "Google" })).toBeChecked();
    await expect(page.getByText(/Setup finishes only when Google confirms/)).toBeVisible();
    // the provider confirms someone else: nothing saved, back with a message
    await page.getByLabel("Your email").fill("ana@example.com");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.waitForURL(/\/dex\//);
    await page.locator('input[name="login"]').fill("ben@example.com");
    await page.locator('input[name="password"]').fill(fs.readFileSync(path.join(os.homedir(), ".lore-dev", "demo-password"), "utf8").trim());
    await page.locator('button[type="submit"], input[type="submit"]').first().click();
    await expect(page).toHaveURL(/\/setup\?error=mismatch/);
    await expect(page.getByTestId("setup-error")).toContainText("ben@example.com");
    await expect(page.getByLabel("Your email")).toHaveValue("ana@example.com");
    expect(((await (await fetch(`http://localhost:${PORT}/setup/status`)).json()) as any).needed).toBe(true);
    // the right person
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await page.waitForURL(/\/dex\//);
    await page.locator('input[name="login"]').fill("ana@example.com");
    await page.locator('input[name="password"]').fill(fs.readFileSync(path.join(os.homedir(), ".lore-dev", "demo-password"), "utf8").trim());
    await page.locator('button[type="submit"], input[type="submit"]').first().click();
    await page.waitForURL(`http://localhost:${PORT}/`);
    await expect(page.getByText("Administration")).toBeVisible();
    expect(((await (await fetch(`http://localhost:${PORT}/setup/status`)).json()) as any).needed).toBe(false);
    // the page is gone for good
    await page.goto("/setup");
    await expect(page).toHaveURL(/\/(signin|$)/);
    await expect(page.getByRole("heading", { name: "Enter the setup code" })).toHaveCount(0);
  });
});
void base;
