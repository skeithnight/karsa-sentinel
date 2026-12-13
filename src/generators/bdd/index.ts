import type { AutomationAction, BDDFeature, BDDScenario, BDDStep, TestCase } from "../../core/schemas/index.js";
import { gherkinLine, toKebabSlug } from "../emitter/index.js";

function sanitizeTag(raw: string): string {
  const cleaned = raw.replace(/^@+/, "").replace(/[^a-zA-Z0-9_-]/g, "-").replace(/^-+|-+$/g, "");
  return cleaned ? `@${cleaned}` : "";
}

export class BDDGenerator {
  generateFeature(
    title: string,
    testCases: TestCase[],
    options: { description?: string; targetUrl?: string; tags?: string[] } = {}
  ): BDDFeature {
    const scenarios: BDDScenario[] = testCases.map((tc, index) => {
      const steps: BDDStep[] = [];

      if (tc.preconditions.length > 0) {
        tc.preconditions.forEach((pre, idx) => {
          steps.push({
            keyword: idx === 0 ? "Given" : "And",
            text: gherkinLine(pre),
          });
        });
      }

      tc.steps.forEach((step, idx) => {
        const kw = step.keyword || (idx === 0 && steps.length === 0 ? "Given" : "When");
        steps.push({
          keyword: kw,
          text: gherkinLine(step.action),
        });
        if (step.expectedResult && step.expectedResult.trim() && kw !== "Then") {
          steps.push({
            keyword: "Then",
            text: gherkinLine(step.expectedResult),
          });
        }
      });

      return {
        id: tc.id || `scenario-${index + 1}`,
        title: gherkinLine(tc.title),
        tags: tc.tags,
        steps,
      };
    });

    const baseTags = ["sentinel-generated", ...(options.tags || [])];

    return {
      id: `feature-${toKebabSlug(title)}`,
      title: gherkinLine(title),
      description: options.description ? gherkinLine(options.description) : undefined,
      targetUrl: options.targetUrl,
      tags: [...new Set(baseTags)],
      scenarios,
    };
  }

  formatGherkin(
    feature: BDDFeature,
    actionsByScenario?: Map<string, AutomationAction[]> | Record<string, AutomationAction[]>
  ): string {
    const lines: string[] = [];

    const featureTags = feature.tags.map(sanitizeTag).filter(Boolean);
    if (featureTags.length > 0) {
      lines.push(featureTags.join(" "));
    }

    lines.push(`Feature: ${gherkinLine(feature.title)}`);
    if (feature.description) {
      lines.push(`  ${gherkinLine(feature.description)}`);
    }
    lines.push("");

    for (const scenario of feature.scenarios) {
      const actions =
        actionsByScenario instanceof Map
          ? actionsByScenario.get(scenario.id)
          : actionsByScenario?.[scenario.id];
      const needsReview = Boolean(
        actions?.some((a) => a.type === "unresolved" || a.resolution?.status === "ambiguous")
      );

      const rawTags = [...scenario.tags, ...(needsReview ? ["needs-review"] : [])];
      const safeTags = [...new Set(rawTags.map(sanitizeTag).filter(Boolean))];
      if (safeTags.length > 0) {
        lines.push(`  ${safeTags.join(" ")}`);
      }
      lines.push(`  Scenario: ${gherkinLine(scenario.title)}`);
      for (const step of scenario.steps) {
        lines.push(`    ${step.keyword} ${gherkinLine(step.text)}`);
      }
      lines.push("");
    }

    return lines.join("\n").trimEnd() + "\n";
  }
}
