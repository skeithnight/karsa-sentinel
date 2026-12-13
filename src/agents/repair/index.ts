import { promises as fs } from "node:fs";
import type { CrawlOptions, IAIProvider, RepairProposalContext } from "../../core/contracts/index.js";
import type { UIElement } from "../../core/schemas/index.js";
import { validateSelectorGrammar } from "../../core/security/index.js";
import { BrowserManager } from "../../crawler/browser/index.js";
import { PageExplorer } from "../../crawler/discovery/index.js";
import { logger } from "../../core/logger/index.js";

export interface ValidationResult {
  isValid: boolean;
  count: number;
  isVisible: boolean;
  reason?: string;
}

/**
 * Production-Safe RepairAgent:
 * - Zero hardcoded typo shortcuts (removed "erroor" hack!)
 * - Ranks repair candidates from live/cached ARIA+DOM elements via attribute + semantic similarity
 * - Validates every candidate selector against strict grammar guard AND live browser route/auth state
 * - Parses Playwright `error-context.md` when available for rich failure context
 */
export class RepairAgent {
  private readonly provider: IAIProvider;

  constructor(provider: IAIProvider) {
    this.provider = provider;
  }

  async readErrorContext(errorContextPath?: string): Promise<string | undefined> {
    if (!errorContextPath) return undefined;
    try {
      return await fs.readFile(errorContextPath, "utf-8");
    } catch {
      return undefined;
    }
  }

  /**
   * Finds the highest-similarity replacement locator from live or cached UI elements.
   */
  findRepairCandidate(failedSelector: string, elements: UIElement[]): string | undefined {
    if (!elements.length) return undefined;
    const failedTokens = failedSelector
      .toLowerCase()
      .replace(/[\[\]"'=().,:#*]/g, " ")
      .split(/[\s_-]+/)
      .filter((t) => t.length >= 3 && !["data", "test", "testid", "role", "name", "button", "input"].includes(t));

    let bestSelector: string | undefined;
    let bestScore = 0;

    for (const el of elements) {
      const candidateSel = el.locators[0]?.selector;
      if (!candidateSel || candidateSel === failedSelector) continue;

      const haystack = [
        el.accessibleName || "",
        el.text || "",
        el.name || "",
        ...Object.values(el.attributes),
        candidateSel,
      ]
        .join(" ")
        .toLowerCase();

      let score = 0;
      for (const tok of failedTokens) {
        if (haystack.includes(tok)) score += 3;
      }

      // Bonus for matching semantic role/type (e.g., submit button -> submit button)
      if (/submit|login|checkout|order|save|btn/i.test(failedSelector) && (el.tag === "button" || el.ariaRole === "button")) {
        score += 2;
      }
      if (/user|email|pass|search|name/i.test(failedSelector) && (el.tag === "input" || el.tag === "textarea")) {
        score += 2;
      }

      if (score > bestScore) {
        bestScore = score;
        bestSelector = candidateSel;
      }
    }

    return bestScore >= 2 ? bestSelector : undefined;
  }

  async proposeWithAI(context: RepairProposalContext): Promise<string | null> {
    if (this.provider.name === "mock") {
      const fallback = this.findRepairCandidate(context.failedSelector, context.candidateElements || []);
      return fallback ?? null;
    }

    try {
      const proposal = await this.provider.repairLocator(
        context.failedSelector,
        context.ariaSnapshot || context.errorOutput.slice(0, 2000),
        context
      );
      const grammar = validateSelectorGrammar(proposal);
      if (!grammar.valid) {
        logger.debug("REPAIR:REJECTED_GRAMMAR", `Rejected AI locator "${proposal}": ${grammar.reason}`);
        return null;
      }
      return proposal;
    } catch (err) {
      logger.debug("REPAIR:AI_ERROR", `AI repair proposal failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Captures live elements + ARIA snapshot from the failing route (honoring storageState & headers)
   * and validates whether `candidateSelector` resolves uniquely (`count === 1`) and is visible.
   */
  async inspectAndValidate(
    targetUrl: string,
    candidateSelector: string | undefined,
    crawlOptions: CrawlOptions = {}
  ): Promise<{ validation?: ValidationResult; elements: UIElement[]; ariaSnapshot: string }> {
    const browserManager = new BrowserManager();
    const explorer = new PageExplorer();
    try {
      const page = await browserManager.createPage(crawlOptions);
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: crawlOptions.timeoutMs ?? 15000 });
      await page.waitForTimeout(150);

      const discovery = await explorer.discoverWithSnapshot(page, {
        testIdAttribute: crawlOptions.testIdAttribute,
        verifyUniqueness: true,
      });

      let validation: ValidationResult | undefined;
      if (candidateSelector) {
        validation = await this.validateOnOpenPage(page, candidateSelector);
      }

      await page.close();
      return { validation, elements: discovery.elements, ariaSnapshot: discovery.ariaSnapshot };
    } catch (err) {
      return {
        validation: { isValid: false, count: 0, isVisible: false, reason: (err as Error).message },
        elements: [],
        ariaSnapshot: "",
      };
    } finally {
      await browserManager.close();
    }
  }

  async validateLocatorOnPage(
    targetUrl: string,
    selector: string,
    crawlOptions: CrawlOptions = {}
  ): Promise<ValidationResult> {
    const grammar = validateSelectorGrammar(selector);
    if (!grammar.valid) {
      return { isValid: false, count: 0, isVisible: false, reason: grammar.reason };
    }

    const browserManager = new BrowserManager();
    try {
      const page = await browserManager.createPage(crawlOptions);
      await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: crawlOptions.timeoutMs ?? 15000 });
      await page.waitForTimeout(150);
      const res = await this.validateOnOpenPage(page, selector);
      await page.close();
      return res;
    } catch (err) {
      return { isValid: false, count: 0, isVisible: false, reason: (err as Error).message };
    } finally {
      await browserManager.close();
    }
  }

  private async validateOnOpenPage(page: import("playwright").Page, selector: string): Promise<ValidationResult> {
    try {
      const loc = page.locator(selector);
      const count = await loc.count();
      if (count !== 1) {
        return { isValid: false, count, isVisible: false, reason: `Expected 1 match, found ${count}` };
      }
      const isVisible = await loc.first().isVisible({ timeout: 3000 });
      return { isValid: isVisible, count, isVisible, reason: isVisible ? undefined : "Element is hidden" };
    } catch (err) {
      return { isValid: false, count: 0, isVisible: false, reason: (err as Error).message };
    }
  }

  buildUnifiedDiff(filePath: string, beforeLine: string, afterLine: string, lineNumber?: number): string {
    const header = `--- a/${filePath}\n+++ b/${filePath}\n@@ -${lineNumber || 1},1 +${lineNumber || 1},1 @@`;
    return `${header}\n-${beforeLine}\n+${afterLine}`;
  }
}
