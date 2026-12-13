import type { CrawlOptions, IBrowserCrawler } from "../../core/contracts/index.js";
import type { BDDFeature, UIElement, VerifiedTraceIR } from "../../core/schemas/index.js";
import { BrowserManager } from "../../crawler/browser/index.js";
import { PageExplorer, type DiscoveryResult } from "../../crawler/discovery/index.js";
import { ScenarioDriver, type ScenarioDriverOptions } from "../../crawler/driver/index.js";

export class ExplorerAgent implements IBrowserCrawler {
  private browserManager = new BrowserManager();
  private pageExplorer = new PageExplorer();
  private scenarioDriver = new ScenarioDriver();

  async explore(url: string, options: CrawlOptions = {}): Promise<UIElement[]> {
    const result = await this.exploreWithSnapshot(url, options);
    return result.elements;
  }

  async exploreWithSnapshot(url: string, options: CrawlOptions = {}): Promise<DiscoveryResult> {
    const page = await this.browserManager.createPage(options);
    try {
      await page.goto(url, { waitUntil: options.waitUntil || "domcontentloaded" });
      await page.waitForTimeout(120);
      return await this.pageExplorer.discoverWithSnapshot(page, {
        testIdAttribute: options.testIdAttribute,
        verifyUniqueness: options.verifyUniqueness ?? true,
      });
    } finally {
      await page.close();
    }
  }

  async driveScenarioTrace(feature: BDDFeature, options: ScenarioDriverOptions = {}): Promise<VerifiedTraceIR> {
    return this.scenarioDriver.compileTrace(feature, options);
  }

  async close(): Promise<void> {
    await this.browserManager.close();
    await this.scenarioDriver.close();
  }
}
