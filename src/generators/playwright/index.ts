import type { AutomationAction, BDDFeature, UIElement } from "../../core/schemas/index.js";
import { compileTargetToPlaywrightCode } from "../../crawler/locators/index.js";
import { PageObjectGenerator } from "../page-object/index.js";
import { tsComment, tsSafeRegex, tsString } from "../emitter/index.js";

export interface PlaywrightSpecOptions {
  targetUrl?: string;
  policy?: "strict" | "warn";
}

/**
 * Generates clean, injection-safe, strict-TypeScript standalone Playwright `.spec.ts` files.
 *
 * - Never emits `test.fail(true)` (which flips broken tests into false-green CI passes!).
 * - Emits explicit `throw new Error('[SENTINEL:UNRESOLVED] ...')` (strict) or `test.fixme()` (warn).
 * - Uses `PageObjectGenerator` (constructor-initialized locators) so standalone POMs compile cleanly with 0 TS2729 errors.
 */
export class PlaywrightGenerator {
  private readonly poGen = new PageObjectGenerator();

  generatePageObject(title: string, elements: UIElement[], targetUrl?: string): string {
    return this.poGen.buildPageObject(title, elements, {
      targetUrl,
      extendBasePage: false,
    }).content;
  }

  generateSpec(
    feature: BDDFeature,
    resolvedActions: Map<string, AutomationAction[]>,
    targetUrlOrOptions?: string | PlaywrightSpecOptions
  ): string {
    const opts: PlaywrightSpecOptions =
      typeof targetUrlOrOptions === "string"
        ? { targetUrl: targetUrlOrOptions }
        : targetUrlOrOptions ?? {};
    const policy = opts.policy ?? "strict";

    const lines: string[] = [
      `import { test, expect } from '@playwright/test';`,
      ``,
      `test.describe(${tsString(feature.title)}, () => {`,
    ];

    for (const scenario of feature.scenarios) {
      const actions = resolvedActions.get(scenario.id) || [];
      lines.push(`  test(${tsString(scenario.title)}, async ({ page }) => {`);

      if (actions.length === 0) {
        lines.push(`    throw new Error(${tsString(`[SENTINEL:UNRESOLVED] Scenario "${scenario.title}" has no steps`)});`);
      } else {
        for (const action of actions) {
          if (action.comment) {
            lines.push(`    // ${tsComment(action.comment)}`);
          }
          if (action.resolution?.status === "ambiguous") {
            const cands = action.resolution.candidates.map((c) => `${c.label} [${c.selector}]`).join(" | ");
            lines.push(`    // ⚠️ AMBIGUOUS (${Math.round(action.resolution.confidence * 100)}%): ${tsComment(cands)}`);
          }
          lines.push(...this.renderAction(action, opts.targetUrl, policy));
        }
      }

      lines.push(`  });`);
      lines.push(``);
    }

    lines.push(`});`);
    lines.push(``);
    return lines.join("\n");
  }

  private renderAction(
    action: AutomationAction,
    fallbackUrl: string | undefined,
    policy: "strict" | "warn"
  ): string[] {
    const targetCode = compileTargetToPlaywrightCode(action.target?.locator, action.target?.spec, "page");

    switch (action.type) {
      case "navigate": {
        const dest = action.value || fallbackUrl || "/";
        return [`    await page.goto(${tsString(dest)}, { waitUntil: 'domcontentloaded' });`];
      }
      case "fill":
        return [`    await ${targetCode}.fill(${tsString(action.value ?? "")});`];
      case "clear":
        return [`    await ${targetCode}.fill('');`];
      case "click":
        return [`    await ${targetCode}.click();`];
      case "dblclick":
        return [`    await ${targetCode}.dblclick();`];
      case "select":
        return [
          `    await ${targetCode}.selectOption({ label: ${tsString(action.value ?? "")} }).catch(() => ${targetCode}.selectOption(${tsString(action.value ?? "")}));`,
        ];
      case "check":
        return [`    await ${targetCode}.check();`];
      case "uncheck":
        return [`    await ${targetCode}.uncheck();`];
      case "hover":
        return [`    await ${targetCode}.hover();`];
      case "press":
        return [`    await page.keyboard.press(${tsString(action.value || "Enter")});`];
      case "wait": {
        const ms = Number.parseInt(action.value || "500", 10) || 500;
        return [`    await page.waitForTimeout(${ms});`];
      }
      case "assert_url":
        return [`    await expect(page).toHaveURL(${tsSafeRegex(action.expected || "/")});`];
      case "assert_visible":
        return [`    await expect(${targetCode}).toBeVisible();`];
      case "assert_hidden":
        return [`    await expect(${targetCode}).toBeHidden();`];
      case "assert_text":
        if (action.expected) {
          return [`    await expect(${targetCode}).toContainText(${tsString(action.expected)});`];
        }
        return [`    await expect(${targetCode}).toBeVisible();`];
      case "assert_value":
        if (action.expected) {
          return [`    await expect(${targetCode}).toHaveValue(${tsString(action.expected)});`];
        }
        return [`    await expect(${targetCode}).not.toHaveValue('');`];
      case "unresolved":
      default: {
        const reason = tsComment(action.resolution?.reasons?.[0] || "No live UI evidence matched this step");
        const msg = `[SENTINEL:UNRESOLVED] ${action.comment || "Unknown step"} — ${reason}`;
        if (policy === "warn") {
          return [
            `    // ⚠️ UNRESOLVED: ${reason}`,
            `    test.fixme(true, ${tsString(msg)});`,
          ];
        }
        return [
          `    // ❌ UNRESOLVED: ${reason}`,
          `    throw new Error(${tsString(msg)});`,
        ];
      }
    }
  }
}
