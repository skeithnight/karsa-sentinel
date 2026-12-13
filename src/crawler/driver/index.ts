import type { Page } from "playwright";
import type { CrawlOptions, IAIProvider } from "../../core/contracts/index.js";
import type {
  AutomationAction,
  BDDFeature,
  RoutePageEvidence,
  UIElement,
  VerifiedTraceIR,
} from "../../core/schemas/index.js";
import type { SentinelEventBus } from "../../core/events/index.js";
import type { ResolutionMemory } from "../../memory/resolutions/index.js";
import { BrowserManager } from "../browser/index.js";
import { PageExplorer, resolvePlaywrightLocator } from "../discovery/index.js";
import { ActionResolver } from "../../resolver/action/index.js";
import { logger } from "../../core/logger/index.js";

export interface ScenarioDriverOptions extends CrawlOptions {
  exploreMode?: "live" | "static" | "skipped";
  targetUrl?: string;
  provider?: IAIProvider;
  useAiTieBreaker?: boolean;
  resolutionMemory?: ResolutionMemory;
  events?: SentinelEventBus;
}

export function deriveRoutePageName(url: string, fallbackTitle: string): { routeKey: string; pageName: string } {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname
      .replace(/\.html?$/i, "")
      .split("/")
      .filter(Boolean);
    if (segments.length === 0) {
      return { routeKey: "/", pageName: fallbackTitle };
    }
    const last = segments[segments.length - 1];
    const routeKey = `/${segments.join("/")}`;
    const pretty = last
      .split(/[-_]+/)
      .filter(Boolean)
      .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
      .join(" ");
    return { routeKey, pageName: pretty || fallbackTitle };
  } catch {
    return { routeKey: "/", pageName: fallbackTitle };
  }
}

/**
 * Execute-then-Compile ScenarioDriver.
 *
 * In `live` mode: walks each BDD scenario step-by-step against the real application using
 * Playwright + ARIA/DOM discovery, executes & verifies every interaction and assertion across
 * page transitions (login -> inventory -> modal -> checkout), and emits a route-grouped
 * `VerifiedTraceIR` ready for pure code compilation.
 *
 * In `static` mode: discovers elements on the initial target URL without clicking (read-only safety valve).
 */
export class ScenarioDriver {
  private readonly browserManager = new BrowserManager();
  private readonly explorer = new PageExplorer();
  private readonly resolver = new ActionResolver();

  async compileTrace(feature: BDDFeature, options: ScenarioDriverOptions = {}): Promise<VerifiedTraceIR> {
    const exploreMode = options.exploreMode ?? "live";
    const targetUrl = options.targetUrl || feature.targetUrl;
    const routesMap = new Map<string, RoutePageEvidence>();
    const actionsByScenario: Record<string, AutomationAction[]> = {};

    let totalSteps = 0;
    let resolvedSteps = 0;
    let ambiguousSteps = 0;
    let unresolvedSteps = 0;
    let liveVerifiedSteps = 0;

    if (exploreMode === "skipped" || !targetUrl) {
      for (const scenario of feature.scenarios) {
        const actions = await this.resolver.resolveScenarioAsync(scenario.steps, [], {
          targetUrl,
          provider: options.provider,
          useAiTieBreaker: options.useAiTieBreaker,
          resolutionMemory: options.resolutionMemory,
        });
        actionsByScenario[scenario.id] = actions;
        for (const a of actions) {
          totalSteps++;
          if (a.resolution?.status === "resolved") resolvedSteps++;
          else if (a.resolution?.status === "ambiguous") ambiguousSteps++;
          else unresolvedSteps++;
        }
      }
      return {
        schemaVersion: 1,
        feature,
        exploreMode: "skipped",
        routes: [],
        actionsByScenario,
        metrics: { totalSteps, resolvedSteps, ambiguousSteps, unresolvedSteps, liveVerifiedSteps },
      };
    }

    try {
      if (exploreMode === "static") {
        const page = await this.browserManager.createPage(options);
        try {
          await page.goto(targetUrl, { waitUntil: options.waitUntil || "domcontentloaded" });
          await this.settlePage(page);
          const discovery = await this.explorer.discoverWithSnapshot(page, {
            testIdAttribute: options.testIdAttribute,
            verifyUniqueness: options.verifyUniqueness ?? true,
          });
          options.events?.emit("crawl:discovered", {
            url: discovery.url,
            elementCount: discovery.elements.length,
            mode: "static",
          });
          this.mergeRouteEvidence(routesMap, discovery.url, feature.title, discovery.elements, discovery.ariaSnapshot);

          for (const scenario of feature.scenarios) {
            const actions = await this.resolver.resolveScenarioAsync(scenario.steps, discovery.elements, {
              targetUrl: discovery.url,
              provider: options.provider,
              useAiTieBreaker: options.useAiTieBreaker,
              resolutionMemory: options.resolutionMemory,
            });
            actionsByScenario[scenario.id] = actions;
            for (const a of actions) {
              totalSteps++;
              if (a.resolution?.status === "resolved") resolvedSteps++;
              else if (a.resolution?.status === "ambiguous") ambiguousSteps++;
              else unresolvedSteps++;
            }
          }
        } finally {
          await page.close();
        }
      } else {
        // LIVE EXECUTE-THEN-COMPILE MODE
        for (const scenario of feature.scenarios) {
          const page = await this.browserManager.createPage(options);
          const scenarioActions: AutomationAction[] = [];
          let effectiveClause: "Given" | "When" | "Then" = "Given";
          let cachedElements: UIElement[] = [];
          let lastUrl = "";

          try {
            // Ensure initial page is loaded if first step isn't explicit navigation
            const firstStep = scenario.steps[0];
            const firstIsNav = firstStep && /\b(navigates?|opens?|visits?|buka|kunjungi)\b/i.test(firstStep.text);
            if (!firstIsNav) {
              await page.goto(targetUrl, { waitUntil: options.waitUntil || "domcontentloaded" });
              await this.settlePage(page);
            }

            for (const step of scenario.steps) {
              totalSteps++;
              if (step.keyword === "Given" || step.keyword === "When" || step.keyword === "Then") {
                effectiveClause = step.keyword;
              }

              // Re-discover live ARIA+DOM whenever page navigated or DOM changed after previous action
              const currentUrl = page.url();
              if (currentUrl && currentUrl !== "about:blank") {
                const discovery = await this.explorer.discoverWithSnapshot(page, {
                  testIdAttribute: options.testIdAttribute,
                  verifyUniqueness: true,
                });
                cachedElements = discovery.elements;
                if (discovery.url !== lastUrl) {
                  lastUrl = discovery.url;
                  options.events?.emit("crawl:discovered", {
                    url: discovery.url,
                    elementCount: discovery.elements.length,
                    mode: "live",
                  });
                }
                this.mergeRouteEvidence(routesMap, discovery.url, feature.title, discovery.elements, discovery.ariaSnapshot);
              }

              const action = await this.resolver.resolveStepAsync(step, cachedElements, {
                targetUrl: page.url() !== "about:blank" ? page.url() : targetUrl,
                effectiveClause,
                provider: options.provider,
                useAiTieBreaker: options.useAiTieBreaker,
                resolutionMemory: options.resolutionMemory,
              });

              const verified = await this.executeActionLive(page, action, targetUrl);
              action.verifiedLive = verified;
              action.pageUrl = page.url() !== "about:blank" ? page.url() : targetUrl;

              if (verified) liveVerifiedSteps++;
              if (action.resolution?.status === "resolved") resolvedSteps++;
              else if (action.resolution?.status === "ambiguous") ambiguousSteps++;
              else unresolvedSteps++;

              options.events?.emit("step:resolved", {
                step: `${step.keyword} ${step.text}`,
                status: action.resolution?.status || "unresolved",
                confidence: action.resolution?.confidence || 0,
              });
              options.events?.emit("step:executed", {
                step: `${step.keyword} ${step.text}`,
                url: action.pageUrl || targetUrl,
                passed: verified,
                locator: action.target?.locator,
              });

              scenarioActions.push(action);

              // Capture post-action DOM if navigation occurred
              await this.settlePage(page);
              if (page.url() !== "about:blank" && page.url() !== lastUrl) {
                const post = await this.explorer.discoverWithSnapshot(page, {
                  testIdAttribute: options.testIdAttribute,
                  verifyUniqueness: true,
                });
                cachedElements = post.elements;
                lastUrl = post.url;
                this.mergeRouteEvidence(routesMap, post.url, feature.title, post.elements, post.ariaSnapshot);
              }
            }
          } finally {
            await page.close();
          }

          actionsByScenario[scenario.id] = scenarioActions;
        }
      }
    } finally {
      await this.browserManager.close();
    }

    return {
      schemaVersion: 1,
      feature,
      exploreMode,
      routes: [...routesMap.values()],
      actionsByScenario,
      metrics: { totalSteps, resolvedSteps, ambiguousSteps, unresolvedSteps, liveVerifiedSteps },
    };
  }

  private async settlePage(page: Page): Promise<void> {
    try {
      await page.waitForLoadState("domcontentloaded", { timeout: 3000 });
      await page.waitForTimeout(120);
    } catch {
      // ignore settle timeout
    }
  }

  private async executeActionLive(page: Page, action: AutomationAction, fallbackUrl: string): Promise<boolean> {
    try {
      switch (action.type) {
        case "navigate": {
          const dest = action.value || fallbackUrl;
          if (!dest) return false;
          await page.goto(dest, { waitUntil: "domcontentloaded", timeout: 10000 });
          await this.settlePage(page);
          return true;
        }
        case "wait": {
          const ms = Math.min(Number.parseInt(action.value || "300", 10) || 300, 2000);
          await page.waitForTimeout(ms);
          return true;
        }
        case "press": {
          await page.keyboard.press(action.value || "Enter");
          return true;
        }
        case "fill":
        case "clear": {
          if (!action.target?.spec) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          await loc.first().fill(action.type === "clear" ? "" : (action.value ?? ""), { timeout: 4000 });
          return true;
        }
        case "click":
        case "dblclick": {
          if (!action.target?.spec) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          if (action.type === "dblclick") {
            await loc.first().dblclick({ timeout: 4000 });
          } else {
            await loc.first().click({ timeout: 4000 });
          }
          return true;
        }
        case "select": {
          if (!action.target?.spec || !action.value) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          try {
            await loc.first().selectOption({ label: action.value }, { timeout: 3000 });
          } catch {
            await loc.first().selectOption(action.value, { timeout: 3000 });
          }
          return true;
        }
        case "check":
        case "uncheck": {
          if (!action.target?.spec) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          if (action.type === "check") {
            await loc.first().check({ timeout: 3000 });
          } else {
            await loc.first().uncheck({ timeout: 3000 });
          }
          return true;
        }
        case "hover": {
          if (!action.target?.spec) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          await loc.first().hover({ timeout: 3000 });
          return true;
        }
        case "assert_url": {
          if (!action.expected) return false;
          await page.waitForTimeout(150);
          return page.url().toLowerCase().includes(action.expected.toLowerCase());
        }
        case "assert_visible": {
          if (!action.target?.spec) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          return await loc.first().isVisible({ timeout: 3000 });
        }
        case "assert_hidden": {
          if (!action.target?.spec) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          return !(await loc.first().isVisible({ timeout: 2000 }));
        }
        case "assert_text": {
          if (!action.target?.spec) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          const text = (await loc.first().innerText({ timeout: 3000 })) || "";
          return action.expected ? text.toLowerCase().includes(action.expected.toLowerCase()) : text.length > 0;
        }
        case "assert_value": {
          if (!action.target?.spec) return false;
          const loc = resolvePlaywrightLocator(page, action.target.spec);
          const val = await loc.first().inputValue({ timeout: 3000 });
          return action.expected ? val === action.expected : val.length > 0;
        }
        default:
          return false;
      }
    } catch (err) {
      logger.debug("DRIVER:STEP_UNVERIFIED", `Live verification failed for "${action.comment}": ${(err as Error).message}`);
      return false;
    }
  }

  private mergeRouteEvidence(
    map: Map<string, RoutePageEvidence>,
    pageUrl: string,
    fallbackTitle: string,
    elements: UIElement[],
    ariaSnapshot: string
  ): void {
    const { routeKey, pageName } = deriveRoutePageName(pageUrl, fallbackTitle);
    const existing = map.get(routeKey);
    if (!existing) {
      map.set(routeKey, { routeKey, pageUrl, pageName, elements, ariaSnapshot });
      return;
    }

    // Merge newly revealed elements (e.g. opened modals or dynamic SPA views) by primary selector
    const seenSelectors = new Set(existing.elements.map((e) => e.locators[0]?.selector || e.id));
    for (const el of elements) {
      const sel = el.locators[0]?.selector || el.id;
      if (!seenSelectors.has(sel)) {
        existing.elements.push(el);
        seenSelectors.add(sel);
      }
    }
    if (ariaSnapshot) {
      existing.ariaSnapshot = ariaSnapshot;
    }
  }

  async close(): Promise<void> {
    await this.browserManager.close();
  }
}
