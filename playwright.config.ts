import "dotenv/config";
import { defineConfig, devices } from "@playwright/test";

const timeout = Number.parseInt(process.env.PLAYWRIGHT_TIMEOUT || "30000", 10);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  timeout: Number.isFinite(timeout) ? timeout : 30000,
  reporter: [
    ["html", { outputFolder: "playwright-report", open: "never" }],
    ["list"],
  ],
  use: {
    baseURL: process.env.BASE_URL || "http://127.0.0.1:4173",
    testIdAttribute: process.env.SENTINEL_TEST_ID_ATTR || "data-test",
    headless: process.env.PLAYWRIGHT_HEADLESS !== "false",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
