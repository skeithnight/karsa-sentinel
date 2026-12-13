import { promises as fs } from "node:fs";
import path from "node:path";
import { detectImportExtension } from "../../generators/emitter/index.js";
import { generateBasePageContent } from "../../generators/page-object/base-page.js";
import { FixtureGenerator } from "../../generators/fixture/index.js";
import { logger } from "../../core/logger/index.js";

export interface InitCommandOptions {
  cwd?: string;
  force?: boolean;
  yes?: boolean;
  url?: string;
  testIdAttr?: string;
  dryRun?: boolean;
}

export interface InitResult {
  mode: "greenfield" | "adopt";
  created: string[];
  skipped: string[];
  updated: string[];
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Non-destructive `karsa-sentinel init`:
 * - Auto-detects Greenfield vs Existing Playwright repo (Adopt mode)
 * - NEVER overwrites existing `playwright.config.ts`, `base.fixture.ts`, `base.page.ts`, or user `npm test` without `--force`
 * - Defaults to Chromium-only (avoids unnecessary ~1GB firefox/webkit downloads)
 */
export async function runInitCommand(options: InitCommandOptions = {}): Promise<InitResult> {
  const cwd = path.resolve(options.cwd || process.cwd());
  const force = options.force ?? false;
  const dryRun = options.dryRun ?? false;
  const baseUrl = options.url || "http://localhost:3000";
  const testIdAttr = options.testIdAttr || "data-test";

  const hasExistingPlaywrightConfig =
    (await fileExists(path.join(cwd, "playwright.config.ts"))) ||
    (await fileExists(path.join(cwd, "playwright.config.js"))) ||
    (await fileExists(path.join(cwd, "playwright.config.mjs")));

  const mode: "greenfield" | "adopt" = hasExistingPlaywrightConfig ? "adopt" : "greenfield";
  const importExt = await detectImportExtension(cwd, "auto");
  const fixtureGen = new FixtureGenerator();

  const created: string[] = [];
  const skipped: string[] = [];
  const updated: string[] = [];

  const writeManagedFile = async (relPath: string, content: string, allowOverwrite: boolean) => {
    const abs = path.join(cwd, relPath);
    const exists = await fileExists(abs);
    if (exists && !allowOverwrite) {
      skipped.push(relPath);
      return;
    }
    if (!dryRun) {
      await fs.mkdir(path.dirname(abs), { recursive: true });
      await fs.writeFile(abs, content, "utf-8");
    }
    if (exists) updated.push(relPath);
    else created.push(relPath);
  };

  // 1. Typed sentinel.config.json (never overwrites unless --force)
  const sentinelConfigJson = JSON.stringify(
    {
      mode: "enterprise",
      exploreMode: "live",
      baseUrl,
      testIdAttribute: testIdAttr,
      dirs: {
        output: "generated",
        features: "features",
        pages: "src/pages",
        steps: "src/steps",
        fixtures: "src/fixtures",
        cache: ".sentinel",
        reports: "sentinel-reports",
      },
      repair: {
        mode: "off",
        maxAttempts: 2,
      },
    },
    null,
    2
  );
  await writeManagedFile("sentinel.config.json", `${sentinelConfigJson}\n`, force);

  // 2. playwright.config.ts (only created in greenfield or --force; never clobbers existing repo!)
  const pwConfig = `import 'dotenv/config';
import { defineConfig, devices } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';

const testDir = defineBddConfig({
  features: 'features/**/*.feature',
  steps: ['src/steps/**/*.ts', 'src/fixtures/base.fixture.ts'],
});

export default defineConfig({
  testDir,
  fullyParallel: true,
  timeout: Number.parseInt(process.env.PLAYWRIGHT_TIMEOUT || '30000', 10) || 30000,
  reporter: [
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['list'],
  ],
  use: {
    baseURL: process.env.BASE_URL || ${JSON.stringify(baseUrl)},
    testIdAttribute: process.env.SENTINEL_TEST_ID_ATTR || ${JSON.stringify(testIdAttr)},
    headless: process.env.PLAYWRIGHT_HEADLESS !== 'false',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
`;
  await writeManagedFile("playwright.config.ts", pwConfig, force);

  // 3. BasePage & user-owned base.fixture.ts + empty pages.generated.ts
  await writeManagedFile("src/pages/base.page.ts", generateBasePageContent(), force);
  await writeManagedFile("src/fixtures/pages.generated.ts", fixtureGen.generatePagesRegistry([], importExt), force);
  await writeManagedFile("src/fixtures/base.fixture.ts", fixtureGen.generateUserOwnedBaseFixture(importExt), force);

  // 4. Neutral .env.example
  const envExample = `# AI Provider: openai | gemini | anthropic | ollama | openai-compatible | 9router | mock
AI_PROVIDER=mock
# OPENAI_API_KEY=sk-...
# GEMINI_API_KEY=AIza...
# ANTHROPIC_API_KEY=sk-ant-...

BASE_URL=${baseUrl}
PLAYWRIGHT_HEADLESS=true
PLAYWRIGHT_TIMEOUT=30000
SENTINEL_REPAIR_MODE=off
`;
  await writeManagedFile(".env.example", envExample, force);

  // 5. Working Quickstart sample spec (works out-of-the-box with parser!)
  const sampleSpec = `# User Authentication

Target URL: ${baseUrl}/login

## Scenario 1: Successful Login
Given user navigates to "${baseUrl}/login"
When user enters "standard_user" into username
And user enters "secret_sauce" into password
And user clicks "Login"
Then user should be redirected to "/inventory"
`;
  await writeManagedFile("docs/specs/login.md", sampleSpec, force);

  // 6. Safely augment package.json scripts without clobbering existing `test` script in adopt mode
  const pkgPath = path.join(cwd, "package.json");
  if (await fileExists(pkgPath)) {
    const raw = await fs.readFile(pkgPath, "utf-8");
    const pkg = JSON.parse(raw) as {
      scripts?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    pkg.scripts = pkg.scripts || {};
    const desiredScripts: Record<string, string> = {
      "sentinel:generate": "karsa-sentinel generate ./docs/specs/login.md",
      "sentinel:run": "karsa-sentinel run",
      "sentinel:doctor": "karsa-sentinel doctor",
      "sentinel:demo": "karsa-sentinel demo",
    };

    let modified = false;
    for (const [k, v] of Object.entries(desiredScripts)) {
      if (!pkg.scripts[k] || force) {
        pkg.scripts[k] = v;
        modified = true;
      }
    }
    if (mode === "greenfield" && (!pkg.scripts.test || pkg.scripts.test.includes("no test specified"))) {
      pkg.scripts.test = "npx bddgen && npx playwright test";
      modified = true;
    }

    if (modified) {
      if (!dryRun) {
        await fs.writeFile(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf-8");
      }
      updated.push("package.json");
    } else {
      skipped.push("package.json");
    }
  }

  logger.info(`\n✅ Karsa Sentinel initialized (${mode === "adopt" ? "Adopt Existing Repo" : "Greenfield"} mode)${dryRun ? " [DRY-RUN]" : ""}`);
  if (created.length) logger.info(`   Created : ${created.join(", ")}`);
  if (updated.length) logger.info(`   Updated : ${updated.join(", ")}`);
  if (skipped.length) logger.info(`   Skipped : ${skipped.join(", ")} (use --force to overwrite)`);
  if (mode === "adopt") {
    logger.info(
      `\n💡 Existing playwright.config detected and preserved. To wire Sentinel BDD features, include:\n` +
        `   defineBddConfig({ features: 'features/**/*.feature', steps: ['src/steps/**/*.ts', 'src/fixtures/base.fixture.ts'] })\n`
    );
  }

  return { mode, created, skipped, updated };
}
