import type { AmbiguityTieBreakContext, IAIProvider, RepairProposalContext } from "../../core/contracts/index.js";
import type {
  NormalizedDocument,
  Requirement,
  TelemetrySummary,
  TestCase,
  TestDesignContext,
} from "../../core/schemas/index.js";
import { sanitizeId } from "../../core/security/index.js";

const NON_FILLABLE_INPUT_TYPES = new Set(["submit", "button", "reset", "hidden", "checkbox", "radio", "file", "image"]);

/**
 * Deterministic offline MockAIProvider for zero-cost local development, unit tests, and `karsa-sentinel demo`.
 * Never invoked silently when a real provider fails; must be explicitly requested.
 */
export class MockAIProvider implements IAIProvider {
  public readonly name = "mock";

  async extractRequirement(doc: NormalizedDocument): Promise<Requirement> {
    const lines = doc.rawContent
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const title = doc.title || lines.find((l) => l.startsWith("#"))?.replace(/^#+\s*/, "") || "Untitled Requirement";
    const urlMatch = doc.rawContent.match(/https?:\/\/[^\s)>\]]+/);

    return {
      id: sanitizeId(doc.sourcePath || title),
      title,
      description: doc.description || lines.slice(0, 3).join(" "),
      sourcePath: doc.sourcePath,
      contentHash: doc.contentHash,
      targetUrl: doc.targetUrl || urlMatch?.[0],
      targetUrls: doc.targetUrls,
      scenarios: doc.sections.length > 0 ? doc.sections : [`Verify ${title}`],
      tags: ["mock"],
      language: doc.language,
      createdAt: new Date().toISOString(),
    };
  }

  async generateRequirements(content: string): Promise<Requirement> {
    return this.extractRequirement({
      schemaVersion: 1,
      sourcePath: "mock-requirement.md",
      format: "markdown",
      contentHash: sanitizeId(content.slice(0, 32)),
      rawContent: content,
      targetUrls: [],
      language: "en",
      sections: [],
      metadata: {},
    });
  }

  async generateTestCases(context: TestDesignContext): Promise<TestCase[]> {
    const { requirement, uiEvidence } = context;

    // Preserve explicit requirement scenarios whenever present
    if (requirement.scenarios.length > 0) {
      return requirement.scenarios.map((rawScenario, idx) => {
        const lines = rawScenario.split("\n").map((l) => l.trim()).filter(Boolean);
        const title = lines[0]?.replace(/^Scenario:\s*/i, "").trim() || `Scenario ${idx + 1}`;
        const stepLines = lines.slice(1);
        const steps =
          stepLines.length > 0
            ? stepLines.map((line, sIdx) => {
                const kwMatch = line.match(/^(Given|When|Then|And|But)\s+(.+)$/i);
                const keyword = kwMatch
                  ? ((kwMatch[1][0].toUpperCase() + kwMatch[1].slice(1).toLowerCase()) as
                      | "Given"
                      | "When"
                      | "Then"
                      | "And"
                      | "But")
                  : sIdx === 0
                    ? "Given"
                    : "When";
                return {
                  stepNumber: sIdx + 1,
                  keyword,
                  action: kwMatch ? kwMatch[2].trim() : line,
                  expectedResult: "",
                };
              })
            : [
                {
                  stepNumber: 1,
                  keyword: "Given" as const,
                  action: `user navigates to "${requirement.targetUrl || "http://localhost:3000"}"`,
                  expectedResult: "Page loads",
                },
              ];

        return {
          id: `tc-${idx + 1}`,
          requirementId: requirement.id,
          title,
          description: title,
          preconditions: [],
          steps,
          priority: "high" as const,
          tags: requirement.tags,
        };
      });
    }

    // Fallback: synthesize grounded steps from real UI evidence (filtering out non-fillable inputs!)
    const fillableInputs = uiEvidence.filter((e) => {
      if (e.tag === "textarea") return true;
      if (e.tag !== "input") return false;
      const type = (e.attributes.type || "text").toLowerCase();
      return !NON_FILLABLE_INPUT_TYPES.has(type);
    });
    const buttons = uiEvidence.filter(
      (e) =>
        e.tag === "button" ||
        e.role === "button" ||
        (e.tag === "input" && ["submit", "button"].includes((e.attributes.type || "").toLowerCase()))
    );

    const steps: TestCase["steps"] = [
      {
        stepNumber: 1,
        keyword: "Given",
        action: `user navigates to "${requirement.targetUrl || "http://localhost:3000"}"`,
        expectedResult: "Page loads successfully",
      },
    ];

    for (const input of fillableInputs.slice(0, 3)) {
      const label = input.accessibleName || input.name || input.attributes.placeholder || "field";
      steps.push({
        stepNumber: steps.length + 1,
        keyword: "When",
        action: `user enters "test_value" into ${label}`,
        expectedResult: "",
      });
    }

    if (buttons[0]) {
      const label = buttons[0].accessibleName || buttons[0].text || buttons[0].name || "submit button";
      steps.push({
        stepNumber: steps.length + 1,
        keyword: "When",
        action: `user clicks "${label}"`,
        expectedResult: "",
      });
    }

    return [
      {
        id: "tc-1",
        requirementId: requirement.id,
        title: `Verify ${requirement.title}`,
        description: requirement.description,
        preconditions: [],
        steps,
        priority: "high",
        tags: requirement.tags,
      },
    ];
  }

  async disambiguateElement(context: AmbiguityTieBreakContext): Promise<string | null> {
    return context.candidates[0]?.elementId ?? null;
  }

  async repairLocator(
    failedSelector: string,
    _pageSnapshot: string,
    context?: RepairProposalContext
  ): Promise<string> {
    if (context?.candidateElements && context.candidateElements.length > 0) {
      const firstValid = context.candidateElements[0]?.locators[0]?.selector;
      if (firstValid && firstValid !== failedSelector) {
        return firstValid;
      }
    }
    return `[data-test="repaired-${failedSelector.replace(/[^a-zA-Z0-9]/g, "")}"]`;
  }

  getTelemetry(): TelemetrySummary {
    return {
      calls: 0,
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      totalLatencyMs: 0,
      estimatedCostUsd: 0,
    };
  }
}
