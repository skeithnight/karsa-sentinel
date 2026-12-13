import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createFixtureServer, type FixtureServerHandle } from "../fixtures/harness/server.js";
import {
  SentinelOrchestrator,
  ExecutionAgent,
  MockAIProvider,
} from "../../src/index.js";
import { runDemoCommand } from "../../src/cli/commands/demo.js";

describe("Offline Deterministic Benchmark & E2E Suite (Chromium)", () => {
  let server: FixtureServerHandle;

  beforeAll(async () => {
    server = await createFixtureServer();
  });

  afterAll(async () => {
    await server.close();
  });

  it("Execute-then-Compile walks multi-page /login -> /inventory -> scoped cart -> modal CRUD and passes first-run Playwright!", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-e2e-multi-"));
    try {
      const specPath = path.join(tmp, "e2e-checkout.md");
      await fs.writeFile(
        specPath,
        `# E-Commerce Multi-Page Flow

Target URL: ${server.url}/login

## Scenario 1: Login, add Backpack to cart, sort and filter
Given user navigates to "${server.url}/login"
When user enters "standard_user" into username
And user enters "secret_sauce" into password
And user clicks "Login"
Then user should be redirected to "/inventory"
When user clicks "Add to cart" on "Sauce Labs Backpack"
Then cart badge displays "1"
When user selects "Price (low to high)" from Sort by dropdown
And user checks "In stock only" checkbox
`,
        "utf-8"
      );

      const orchestrator = new SentinelOrchestrator(new MockAIProvider(), {
        memoryRoot: path.join(tmp, ".sentinel", "memory"),
      });

      const gen = await orchestrator.run(specPath, {
        baseDir: tmp,
        outputDir: path.join(tmp, "generated"),
        mode: "standalone",
        exploreMode: "live",
        targetUrl: `${server.url}/login`,
        force: true,
      });

      // Verify Execute-then-Compile visited BOTH /login and /inventory routes!
      expect(gen.traceIR?.routes.length).toBeGreaterThanOrEqual(2);
      expect(gen.traceIR?.metrics.unresolvedSteps).toBe(0);
      expect(gen.traceIR?.metrics.liveVerifiedSteps).toBe(gen.traceIR?.metrics.totalSteps);

      // Execute generated standalone spec deterministically in Chromium
      const execAgent = new ExecutionAgent({ provider: new MockAIProvider() });
      const run = await execAgent.executeAndReport(gen.artifacts.specFile!, {
        cwd: tmp,
        mode: "standalone",
        baseUrl: server.url,
        repairMode: "off",
        reportDir: path.join(tmp, "sentinel-reports"),
        reportFormats: ["json", "junit", "html"],
      });

      expect(run.passed).toBe(true);
      expect(run.passedTests).toBe(1);
      expect(run.failedTests).toBe(0);
      expect(run.reportPaths?.jsonPath).toBeDefined();
      expect(run.reportPaths?.junitPath).toBeDefined();
      expect(run.reportPaths?.htmlPath).toBeDefined();
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("imports Bahasa Indonesia CSV manual test cases -> live verifies -> passes Playwright!", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-e2e-csv-"));
    try {
      const csvPath = path.join(tmp, "login-id.csv");
      await fs.writeFile(
        csvPath,
        `Fitur,Skenario,URL,Langkah,Hasil
Autentikasi ID,Login Sukses Bahasa Indonesia,${server.url}/login,"1. pengguna memasukkan ""standard_user"" ke username
2. pengguna memasukkan ""secret_sauce"" ke kata sandi
3. pengguna klik tombol ""Masuk""","pengguna diarahkan ke ""/inventory"""
`,
        "utf-8"
      );

      const orchestrator = new SentinelOrchestrator(new MockAIProvider(), {
        memoryRoot: path.join(tmp, ".sentinel", "memory"),
      });

      const gen = await orchestrator.run(csvPath, {
        baseDir: tmp,
        outputDir: path.join(tmp, "generated"),
        mode: "standalone",
        exploreMode: "live",
        force: true,
      });

      expect(gen.traceIR?.metrics.unresolvedSteps).toBe(0);

      const execAgent = new ExecutionAgent({ provider: new MockAIProvider() });
      const run = await execAgent.executeAndReport(gen.artifacts.specFile!, {
        cwd: tmp,
        mode: "standalone",
        baseUrl: server.url,
        repairMode: "off",
      });
      expect(run.passed).toBe(true);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("handles Dynamic SPA with zero data-testid using ARIA-first locators", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-e2e-spa-"));
    try {
      const specPath = path.join(tmp, "spa.md");
      await fs.writeFile(
        specPath,
        `# Dynamic SPA Settings

Target URL: ${server.url}/spa?delayMs=30

## Scenario 1: Save workspace settings
Given user navigates to "${server.url}/spa?delayMs=30"
When user enters "Karsa HQ" into Workspace Name
And user clicks "Save Changes"
Then status displays "Saved: Karsa HQ"
`,
        "utf-8"
      );

      const orchestrator = new SentinelOrchestrator(new MockAIProvider(), {
        memoryRoot: path.join(tmp, ".sentinel", "memory"),
      });

      const gen = await orchestrator.run(specPath, {
        baseDir: tmp,
        outputDir: path.join(tmp, "generated"),
        mode: "standalone",
        exploreMode: "live",
        force: true,
      });

      expect(gen.traceIR?.metrics.unresolvedSteps).toBe(0);
      const execAgent = new ExecutionAgent({ provider: new MockAIProvider() });
      const run = await execAgent.executeAndReport(gen.artifacts.specFile!, {
        cwd: tmp,
        mode: "standalone",
        baseUrl: server.url,
        repairMode: "off",
      });
      expect(run.passed).toBe(true);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("Safe Self-Healing Gauntlet: heals LOCATOR_DRIFT (/broken-locator?v=2) AND blocks repair on APP_DEFECT (/failure-modes/app-bug)", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-e2e-heal-"));
    try {
      // 1. True LOCATOR_DRIFT test pointing at /broken-locator?v=2 with stale v=1 selector
      const driftSpec = path.join(tmp, "drift.spec.ts");
      const driftCode = `import { test, expect } from '@playwright/test';
test('submit checkout order', async ({ page }) => {
  await page.goto('${server.url}/broken-locator?v=2');
  await page.locator('[data-test="submit-order"]').click({ timeout: 2000 });
  await expect(page.locator('[data-test="order-status"]')).toContainText('Order Confirmed');
});
`;
      await fs.writeFile(driftSpec, driftCode, "utf-8");

      const execAgent = new ExecutionAgent({ provider: new MockAIProvider() });

      // 1a. Suggest mode proposes unified diff WITHOUT touching file on disk!
      const suggestRes = await execAgent.executeAndReport(driftSpec, {
        cwd: tmp,
        mode: "standalone",
        baseUrl: `${server.url}/broken-locator?v=2`,
        repairMode: "suggest",
      });
      expect(suggestRes.passed).toBe(false);
      expect(suggestRes.repairAttempts[0]?.outcome).toBe("suggested");
      expect(['[data-test="checkout-submit"]', 'role=button[name="Submit Order"]']).toContain(
        suggestRes.repairAttempts[0]?.afterSelector
      );
      expect(await fs.readFile(driftSpec, "utf-8")).toBe(driftCode); // file untouched!

      // 1b. Apply mode patches selector, validates live, re-runs GREEN!
      const applyRes = await execAgent.executeAndReport(driftSpec, {
        cwd: tmp,
        mode: "standalone",
        baseUrl: `${server.url}/broken-locator?v=2`,
        repairMode: "apply",
      });
      expect(applyRes.passed).toBe(true);
      expect(applyRes.repairAttempts[0]?.outcome).toBe("healed");
      const healedContent = await fs.readFile(driftSpec, "utf-8");
      expect(
        healedContent.includes('[data-test="checkout-submit"]') ||
          healedContent.includes('role=button[name="Submit Order"]')
      ).toBe(true);

      // 2. Real APP_DEFECT_OR_ASSERTION -> MUST BLOCK repair and leave file 100% untouched!
      const bugSpec = path.join(tmp, "app-bug.spec.ts");
      const bugCode = `import { test, expect } from '@playwright/test';
test('order total matches expected price', async ({ page }) => {
  await page.goto('${server.url}/failure-modes/app-bug');
  await expect(page.locator('[data-test="order-total"]')).toContainText('$29.99', { timeout: 1500 });
});
`;
      await fs.writeFile(bugSpec, bugCode, "utf-8");

      const bugRes = await execAgent.executeAndReport(bugSpec, {
        cwd: tmp,
        mode: "standalone",
        baseUrl: `${server.url}/failure-modes/app-bug`,
        repairMode: "apply",
      });
      expect(bugRes.passed).toBe(false);
      expect(bugRes.repairAttempts[0]?.outcome).toBe("blocked");
      expect(bugRes.repairAttempts[0]?.diagnosisCategory).toBe("APP_DEFECT_OR_ASSERTION");
      expect(await fs.readFile(bugSpec, "utf-8")).toBe(bugCode); // NEVER auto-edited!
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("60-second zero-config `karsa-sentinel demo` runs end-to-end and passes green", async () => {
    const res = await runDemoCommand();
    try {
      expect(res.passed).toBe(true);
      expect(res.liveVerifiedSteps).toBe(res.totalSteps);
      expect(res.reportHtmlPath).toBeDefined();
    } finally {
      await fs.rm(res.workspaceDir, { recursive: true, force: true });
    }
  });
});
