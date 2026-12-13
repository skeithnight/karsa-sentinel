import type { Frame, Locator, Page } from "playwright";
import type { LocatorSpec, UIElement } from "../../core/schemas/index.js";
import { LocatorGenerator, type RawElementInfo } from "../locators/index.js";
import { logger } from "../../core/logger/index.js";

export interface DiscoveryResult {
  url: string;
  elements: UIElement[];
  ariaSnapshot: string;
}

export interface DiscoveryOptions {
  testIdAttribute?: string;
  verifyUniqueness?: boolean;
  includeHidden?: boolean;
}

const INTERACTIVE_QUERY = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "[role]",
  "[data-testid]",
  "[data-test]",
  "[data-cy]",
  "h1",
  "h2",
  "h3",
].join(", ");

export function resolvePlaywrightLocator(pageOrFrame: Page | Frame, spec: LocatorSpec): Locator {
  let root: Page | Frame | Locator = pageOrFrame;

  if (spec.filterText) {
    const containerRole = (spec.containerRole || "listitem") as Parameters<Page["getByRole"]>[0];
    root = root.getByRole(containerRole).filter({ hasText: spec.filterText });
  }

  let loc: Locator;
  switch (spec.kind) {
    case "testId":
      loc = root.getByTestId(spec.value);
      break;
    case "role":
      loc = root.getByRole(spec.role as Parameters<Page["getByRole"]>[0], spec.name ? { name: spec.name, exact: spec.exact } : undefined);
      break;
    case "label":
      loc = root.getByLabel(spec.value);
      break;
    case "placeholder":
      loc = root.getByPlaceholder(spec.value);
      break;
    case "text":
      loc = root.getByText(spec.value);
      break;
    case "css":
    case "xpath":
    default:
      loc = root.locator(spec.value);
      break;
  }

  return spec.nth !== undefined ? loc.nth(spec.nth) : loc;
}

/**
 * ARIA-first + interactive DOM discovery engine.
 * Zero app-specific hardcoding; captures Playwright native `ariaSnapshot()`, computed labels,
 * container ancestry (cards/rows/dialogs), same-origin iframes, visibility, and live uniqueness.
 */
export class PageExplorer {
  private locatorGen = new LocatorGenerator();

  async discover(page: Page, options: DiscoveryOptions = {}): Promise<UIElement[]> {
    const result = await this.discoverWithSnapshot(page, options);
    return result.elements;
  }

  async discoverWithSnapshot(page: Page, options: DiscoveryOptions = {}): Promise<DiscoveryResult> {
    const pageUrl = page.url();
    const testIdAttr = options.testIdAttribute || "data-test";
    const includeHidden = options.includeHidden ?? false;

    // 1. Capture native Playwright ARIA snapshot (works on Playwright >= 1.50)
    let ariaSnapshot = "";
    try {
      ariaSnapshot = await page.locator("body").ariaSnapshot({ timeout: 5000 });
    } catch (err) {
      logger.debug("CRAWLER:ARIA_FALLBACK", `ariaSnapshot failed, continuing with DOM extraction: ${(err as Error).message}`);
    }

    // 2. Discover across main frame + same-origin child frames
    const allElements: UIElement[] = [];
    const frames = page.frames();

    for (let fIdx = 0; fIdx < frames.length; fIdx++) {
      const frame = frames[fIdx];
      const isMain = frame === page.mainFrame();
      if (!isMain) {
        try {
          const mainOrigin = new URL(pageUrl).origin;
          const frameOrigin = new URL(frame.url()).origin;
          if (mainOrigin !== frameOrigin) continue;
        } catch {
          continue;
        }
      }

      const frameElements = await this.extractFromFrame(frame, pageUrl, testIdAttr, includeHidden, isMain ? undefined : `iframe >> nth=${fIdx - 1}`);
      allElements.push(...frameElements);
    }

    // 3. Optional live uniqueness verification (promotes unique verified locators to top)
    if (options.verifyUniqueness) {
      for (const el of allElements.slice(0, 60)) {
        for (const cand of el.locators.slice(0, 3)) {
          if (!cand.spec) continue;
          try {
            const loc = resolvePlaywrightLocator(page, cand.spec);
            const count = await loc.count();
            const isUnique = count === 1;
            cand.verifiedUnique = isUnique;
            cand.spec.verifiedUnique = isUnique;
            if (isUnique) {
              cand.confidence = Math.min(0.99, cand.confidence + 0.03);
            } else if (count > 1) {
              cand.confidence = Math.max(0.2, cand.confidence - 0.35);
            }
          } catch {
            // locator check failed; keep unverified
          }
        }
        el.locators.sort((a, b) => {
          if (a.verifiedUnique !== b.verifiedUnique) return a.verifiedUnique ? -1 : 1;
          return b.confidence - a.confidence;
        });
      }
    }

    return {
      url: pageUrl,
      elements: allElements,
      ariaSnapshot,
    };
  }

  private async extractFromFrame(
    frame: Frame,
    pageUrl: string,
    testIdAttr: string,
    includeHidden: boolean,
    frameSelector?: string
  ): Promise<UIElement[]> {
    try {
      const rawItems = await frame.$$eval(
        INTERACTIVE_QUERY,
        (nodes, cfg: { testIdAttr: string; includeHidden: boolean }) => {
          const seen = new Set<Element>();
          const out: Array<{
            tag: string;
            id: string;
            name: string;
            type: string;
            role: string;
            ariaLabel: string;
            labelText: string;
            placeholder: string;
            text: string;
            dataTestId: string;
            dataTestAttr: string;
            visible: boolean;
            enabled: boolean;
            containerText: string;
            containerRole: string;
            attributes: Record<string, string>;
          }> = [];

          for (const node of nodes) {
            if (seen.has(node)) continue;
            seen.add(node);

            const el = node as HTMLElement;
            const style = window.getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            const isHidden =
              style.display === "none" ||
              style.visibility === "hidden" ||
              el.hasAttribute("hidden") ||
              (el.getAttribute("type") === "hidden") ||
              (rect.width === 0 && rect.height === 0 && el.tagName.toLowerCase() !== "option");

            if (isHidden && !cfg.includeHidden) continue;

            // Compute associated <label> text
            let labelText = "";
            if (el.id) {
              const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
              if (lbl) labelText = (lbl.textContent || "").trim();
            }
            if (!labelText) {
              const parentLabel = el.closest("label");
              if (parentLabel) {
                labelText = (parentLabel.textContent || "").trim();
              }
            }

            // Compute aria-labelledby
            let ariaLabel = el.getAttribute("aria-label") || "";
            if (!ariaLabel && el.getAttribute("aria-labelledby")) {
              const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/);
              ariaLabel = ids
                .map((id) => document.getElementById(id)?.textContent?.trim() || "")
                .filter(Boolean)
                .join(" ");
            }

            // Detect enclosing card / listitem / row / dialog for scoped locators
            let containerText = "";
            let containerRole = "";
            const container = el.closest('[role="listitem"], li, [role="row"], tr, [role="dialog"], article');
            if (container && container !== el) {
              const heading = container.querySelector("h1, h2, h3, h4, strong, [data-test*='name'], [data-test*='title']");
              const rawContainer = (heading?.textContent || container.textContent || "").trim().replace(/\s+/g, " ");
              if (rawContainer && rawContainer.length <= 80) {
                containerText = rawContainer;
              }
              const cTag = container.tagName.toLowerCase();
              containerRole =
                container.getAttribute("role") ||
                (cTag === "li" ? "listitem" : cTag === "tr" ? "row" : cTag === "article" ? "article" : "listitem");
            }

            // Collect non-empty attributes only (prevents empty boolean attr noise)
            const attributes: Record<string, string> = {};
            for (const attr of Array.from(el.attributes)) {
              if (attr.value && attr.value.trim().length > 0) {
                attributes[attr.name] = attr.value.trim();
              }
            }

            const dataTestCandidates = [cfg.testIdAttr, "data-testid", "data-test", "data-cy"];
            let dataTestId = "";
            let dataTestAttr = "";
            for (const attrName of dataTestCandidates) {
              const v = el.getAttribute(attrName);
              if (v && v.trim()) {
                dataTestId = v.trim();
                dataTestAttr = attrName;
                break;
              }
            }

            const text = (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 120);
            const disabled = (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true";

            out.push({
              tag: el.tagName.toLowerCase(),
              id: el.id || "",
              name: el.getAttribute("name") || "",
              type: el.getAttribute("type") || "",
              role: el.getAttribute("role") || "",
              ariaLabel,
              labelText,
              placeholder: el.getAttribute("placeholder") || "",
              text,
              dataTestId,
              dataTestAttr,
              visible: !isHidden,
              enabled: !disabled,
              containerText,
              containerRole,
              attributes,
            });
          }

          return out;
        },
        { testIdAttr, includeHidden }
      );

      return rawItems.map((item, idx) => {
        const accessibleName = item.ariaLabel || item.labelText || item.placeholder || item.text || item.name || item.id || "";
        const rawInfo: RawElementInfo = {
          tag: item.tag,
          id: item.id || undefined,
          name: item.name || undefined,
          type: item.type || undefined,
          role: item.role || undefined,
          ariaRole: item.role || undefined,
          accessibleName: accessibleName || undefined,
          ariaLabel: item.ariaLabel || undefined,
          labelText: item.labelText || undefined,
          placeholder: item.placeholder || undefined,
          text: item.text || undefined,
          dataTestId: item.dataTestId || undefined,
          dataTestAttr: item.dataTestAttr || undefined,
          containerText: item.containerText || undefined,
          containerRole: item.containerRole || undefined,
          frameSelector,
        };

        const locators = this.locatorGen.generate(rawInfo);

        return {
          id: `el-${idx + 1}`,
          tag: item.tag,
          role: item.role || undefined,
          ariaRole: item.role || undefined,
          accessibleName: accessibleName || undefined,
          name: item.name || item.id || undefined,
          text: item.text || undefined,
          visible: item.visible,
          enabled: item.enabled,
          inShadowDom: false,
          frameUrl: frameSelector ? frame.url() : undefined,
          containerText: item.containerText || undefined,
          containerRole: item.containerRole || undefined,
          attributes: item.attributes,
          locators,
          pageUrl,
        };
      });
    } catch (err) {
      logger.debug("CRAWLER:FRAME_ERROR", `Failed to inspect frame: ${(err as Error).message}`);
      return [];
    }
  }
}
