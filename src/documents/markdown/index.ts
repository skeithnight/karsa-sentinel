import crypto from "node:crypto";
import path from "node:path";
import type { IDocumentParser } from "../../core/contracts/index.js";
import {
  NormalizedDocumentSchema,
  RequirementSchema,
  type NormalizedDocument,
  type Requirement,
} from "../../core/schemas/index.js";
import { sanitizeId } from "../../core/security/index.js";

const STEP_KEYWORD_MAP: Record<string, "Given" | "When" | "Then" | "And" | "But"> = {
  given: "Given",
  when: "When",
  then: "Then",
  and: "And",
  but: "But",
  // Bahasa Indonesia Gherkin keywords
  diberikan: "Given",
  dengan: "Given",
  ketika: "When",
  saat: "When",
  apabila: "When",
  maka: "Then",
  dan: "And",
  tetapi: "But",
  namun: "But",
};

const STEP_LINE_REGEX =
  /^(?:[-*+]\s+|\d+\.\s+)?(?:\*\*|__)?(Given|When|Then|And|But|Diberikan|Dengan|Ketika|Saat|Apabila|Maka|Dan|Tetapi|Namun)(?:\*\*|__)?[:\s]+(.+)$/i;

const SCENARIO_HEADER_REGEX =
  /^#{2,4}\s+(?:Scenario|Skenario|Test\s*Case|Case)\s*\d*[:.\-]?\s*(.*)$/i;

const PLAIN_SCENARIO_REGEX = /^(?:Scenario|Skenario)\s*\d*[:.\-]\s*(.+)$/i;

export function detectLanguage(content: string): "en" | "id" | "mixed" {
  const idHits = (
    content.match(/\b(diberikan|ketika|maka|pengguna|halaman|tombol|masukkan|klik|melihat|berhasil|gagal|skenario)\b/gi) || []
  ).length;
  const enHits = (
    content.match(/\b(given|when|then|user|page|button|enter|click|sees|should|scenario|login)\b/gi) || []
  ).length;
  if (idHits >= 2 && enHits >= 2) return "mixed";
  if (idHits >= 2) return "id";
  return "en";
}

export function normalizeStepLine(rawLine: string): string | null {
  const trimmed = rawLine.trim();
  const match = trimmed.match(STEP_LINE_REGEX);
  if (!match) return null;
  const canonicalKw = STEP_KEYWORD_MAP[match[1].toLowerCase()];
  if (!canonicalKw) return null;
  const text = match[2].replace(/^\*\*\s*/, "").trim();
  return `${canonicalKw} ${text}`;
}

export function extractUrls(content: string): string[] {
  const matches = content.match(/https?:\/\/[^\s)>\]"'`]+/g) || [];
  const cleaned = matches.map((u) => u.replace(/[.,;]+$/, ""));
  return [...new Set(cleaned)];
}

export class MarkdownRequirementParser implements IDocumentParser {
  public readonly name = "markdown";

  supports(filePath: string): boolean {
    const lower = filePath.toLowerCase();
    return lower.endsWith(".md") || lower.endsWith(".markdown");
  }

  async normalize(filePath: string, content: string): Promise<NormalizedDocument> {
    const hash = crypto.createHash("sha256").update(content).digest("hex");
    const lines = content.split(/\r?\n/);
    const urls = extractUrls(content);

    let title = path.basename(filePath, path.extname(filePath));
    const descriptionLines: string[] = [];
    const sections: string[] = [];
    let currentScenarioTitle: string | null = null;
    let currentSteps: string[] = [];
    let inCodeFence = false;

    const flushScenario = () => {
      if (currentScenarioTitle) {
        if (currentSteps.length > 0) {
          sections.push(`${currentScenarioTitle}\n${currentSteps.join("\n")}`);
        } else {
          sections.push(currentScenarioTitle);
        }
        currentScenarioTitle = null;
        currentSteps = [];
      }
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (trimmed.startsWith("```")) {
        inCodeFence = !inCodeFence;
        continue;
      }
      if (inCodeFence || !trimmed) continue;

      if (trimmed.startsWith("# ") && !trimmed.startsWith("## ")) {
        title = trimmed.replace(/^#\s+(?:Feature:\s*|Fitur:\s*)?/i, "").trim();
        continue;
      }

      const headingScenario = trimmed.match(SCENARIO_HEADER_REGEX);
      if (headingScenario) {
        flushScenario();
        currentScenarioTitle = headingScenario[1]?.trim() || `Scenario ${sections.length + 1}`;
        continue;
      }

      const plainScenario = trimmed.match(PLAIN_SCENARIO_REGEX);
      if (plainScenario) {
        flushScenario();
        currentScenarioTitle = plainScenario[1].trim();
        continue;
      }

      const normalizedStep = normalizeStepLine(trimmed);
      if (normalizedStep) {
        if (!currentScenarioTitle) {
          currentScenarioTitle = title;
        }
        currentSteps.push(normalizedStep);
        continue;
      }

      // Generic heading that might wrap description or scenarios
      if (trimmed.startsWith("## ")) {
        const headingText = trimmed.replace(/^##+\s+/, "").trim();
        if (/^(scenarios?|test\s*cases?|skenario|acceptance\s*criteria)$/i.test(headingText)) {
          continue;
        }
        if (currentScenarioTitle && currentSteps.length > 0) {
          flushScenario();
        }
        continue;
      }

      if (!currentScenarioTitle && !trimmed.startsWith("http") && !/^target\s*url\s*:/i.test(trimmed)) {
        descriptionLines.push(trimmed);
      }
    }

    flushScenario();

    return NormalizedDocumentSchema.parse({
      schemaVersion: 1,
      sourcePath: filePath,
      format: "markdown",
      contentHash: hash,
      rawContent: content,
      title,
      description: descriptionLines.slice(0, 8).join("\n") || title,
      targetUrl: urls[0],
      targetUrls: urls,
      language: detectLanguage(content),
      sections,
      metadata: {},
    });
  }

  async parse(filePath: string, content: string): Promise<Requirement> {
    const doc = await this.normalize(filePath, content);
    const slugId = sanitizeId(path.basename(filePath, path.extname(filePath)) || doc.title || "requirement");

    return RequirementSchema.parse({
      id: `req-${slugId}`,
      title: doc.title || "Untitled Feature",
      description: doc.description || doc.title || "",
      sourcePath: doc.sourcePath,
      contentHash: doc.contentHash,
      targetUrl: doc.targetUrl,
      targetUrls: doc.targetUrls,
      scenarios: doc.sections,
      tags: ["markdown"],
      language: doc.language,
      createdAt: new Date().toISOString(),
    });
  }
}
