import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import type { CrawlOptions } from "../../core/contracts/index.js";

export class BrowserManager {
  private browser: Browser | null = null;
  private contexts: BrowserContext[] = [];

  async launch(headless?: boolean): Promise<Browser> {
    if (!this.browser) {
      const effectiveHeadless =
        headless !== undefined ? headless : process.env.PLAYWRIGHT_HEADLESS !== "false";
      this.browser = await chromium.launch({ headless: effectiveHeadless });
    }
    return this.browser;
  }

  async createPage(options: CrawlOptions = {}): Promise<Page> {
    const browser = await this.launch(options.headless);
    const contextOptions: Parameters<Browser["newContext"]>[0] = {};

    if (options.storageState) {
      contextOptions.storageState = options.storageState;
    }
    if (options.extraHTTPHeaders && Object.keys(options.extraHTTPHeaders).length > 0) {
      contextOptions.extraHTTPHeaders = options.extraHTTPHeaders;
    }

    const context = await browser.newContext(contextOptions);
    if (options.cookies && options.cookies.length > 0) {
      await context.addCookies(options.cookies);
    }

    const timeoutEnv = process.env.PLAYWRIGHT_TIMEOUT
      ? Number.parseInt(process.env.PLAYWRIGHT_TIMEOUT, 10)
      : undefined;
    const timeoutMs =
      options.timeoutMs ?? (timeoutEnv && Number.isFinite(timeoutEnv) ? timeoutEnv : 30000);

    context.setDefaultTimeout(timeoutMs);
    context.setDefaultNavigationTimeout(timeoutMs);
    this.contexts.push(context);

    return context.newPage();
  }

  async close(): Promise<void> {
    for (const ctx of this.contexts) {
      try {
        await ctx.close();
      } catch {
        // already closed
      }
    }
    this.contexts = [];

    if (this.browser) {
      try {
        await this.browser.close();
      } catch {
        // already closed
      }
      this.browser = null;
    }
  }
}
