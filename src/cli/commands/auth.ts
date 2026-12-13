import { promises as fs } from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { chromium } from "playwright";
import { assertInsideWorkspace } from "../../core/security/index.js";
import { logger } from "../../core/logger/index.js";

export interface AuthSaveOptions {
  out?: string;
  cwd?: string;
  headless?: boolean;
  timeoutMs?: number;
}

/**
 * Interactive `karsa-sentinel auth save <loginUrl>` helper:
 * Launches Playwright so a QA engineer can log in once (including SSO/MFA),
 * then persists cookies & localStorage into a Playwright `storageState` JSON file.
 */
export async function runAuthSaveCommand(
  loginUrl: string,
  options: AuthSaveOptions = {}
): Promise<{ storageStatePath: string }> {
  const cwd = path.resolve(options.cwd || process.cwd());
  const outPath = assertInsideWorkspace(cwd, options.out || path.join(cwd, ".sentinel", "auth.json"));
  await fs.mkdir(path.dirname(outPath), { recursive: true });

  const browser = await chromium.launch({ headless: options.headless ?? false });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(loginUrl, { waitUntil: "domcontentloaded", timeout: options.timeoutMs ?? 30000 });

    logger.info(`\n🔐 Browser opened at ${loginUrl}`);
    logger.info(`   Complete login in the browser window, then press ENTER here to save storageState...\n`);

    if (!options.headless && process.stdin.isTTY) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      await rl.question("Press ENTER once logged in > ");
      rl.close();
    }

    await context.storageState({ path: outPath });
    logger.info(`✅ Saved Playwright storageState to ${outPath}`);
    logger.info(`   Use it via: karsa-sentinel generate <spec> --storage-state ${path.relative(cwd, outPath)}`);
    return { storageStatePath: outPath };
  } finally {
    await browser.close();
  }
}
