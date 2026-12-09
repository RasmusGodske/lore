import { defineConfig, devices } from "@playwright/test";

/**
 * Behaviour tests of the screens, driven in a real browser against the running stack and the development stand-ins
 * (dev/up.sh, dev/lore-up.sh). They check what a person can do, not how pixels look.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  use: { baseURL: process.env.LORE_UI_URL ?? process.env.LORE_TEST_URL ?? "http://localhost:8480", trace: "retain-on-failure", ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
  outputDir: "test-results",
});
