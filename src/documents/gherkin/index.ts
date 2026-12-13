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
import { detectLanguage, extractUrls, normalizeStepLine } from "../markdown/index.js";

/**
 * Parses existing Gherkin `.feature` files (English and Bahasa Indonesia keywords)
 * so teams can feed existing BDD specs directly into Karsa Sentinel without rewriting to Markdown.
 */
export class GherkinFeatureParser implements IDocumentParser {
  public readonly name = "gherkin";

  supports(filePath: string): boolean {
    return filePath.toLowerCase().endsWith(".feature");
  }

  async normalize(filePath: string, content: string): Promise<NormalizedDocument> {
    const hash = crypto.createHash("sha256").update(content).digest("hex");
    const lines = content.split(/\r?\n/);
    const urls = extractUrls(content);

    let title = path.basename(filePath, ".feature");
    const descriptionLines: string[] = [];
    const backgroundSteps: string[] = [];
    const sections: string[] = [];
    let currentMode: "header" | "background" | "scenario" = "header";
    let currentTitle: string | null = null;
    let currentSteps: string[] = [];

    const flush = () => {
      if (currentTitle) {
        const combined = [...backgroundSteps, ...currentSteps];
        sections.push(combined.length > 0 ? `${currentTitle}\n${combined.join("\n")}` : currentTitle);
        currentTitle = null;
        currentSteps = [];
      }
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("@")) continue;

      const featureMatch = trimmed.match(/^(?:Feature|Fitur):\s*(.+)$/i);
      if (featureMatch) {
        title = featureMatch[1].trim();
        currentMode = "header";
        continue;
      }

      if (/^(?:Background|Latar\s+Belakang):/i.test(trimmed)) {
        flush();
        currentMode = "background";
        continue;
      }

      const scenarioMatch = trimmed.match(/^(?:Scenario(?:\s+Outline)?|Skenario(?:\s+Outline)?):\s*(.+)$/i);
      if (scenarioMatch) {
        flush();
        currentMode = "scenario";
        currentTitle = scenarioMatch[1].trim();
        continue;
      }

      const step = normalizeStepLine(trimmed);
      if (step) {
        if (currentMode === "background") {
          backgroundSteps.push(step);
        } else {
          if (!currentTitle) currentTitle = title;
          currentSteps.push(step);
        }
        continue;
      }

      if (currentMode === "header") {
        descriptionLines.push(trimmed);
      }
    }

    flush();

    return NormalizedDocumentSchema.parse({
      schemaVersion: 1,
      sourcePath: filePath,
      format: "gherkin",
      contentHash: hash,
      rawContent: content,
      title,
      description: descriptionLines.join("\n") || title,
      targetUrl: urls[0],
      targetUrls: urls,
      language: detectLanguage(content),
      sections,
      metadata: {},
    });
  }

  async parse(filePath: string, content: string): Promise<Requirement> {
    const doc = await this.normalize(filePath, content);
    const slugId = sanitizeId(path.basename(filePath, ".feature") || doc.title || "feature");
    const tags = (content.match(/@[a-zA-Z0-9_-]+/g) || []).map((t) => t.replace(/^@/, ""));

    return RequirementSchema.parse({
      id: `req-${slugId}`,
      title: doc.title || "Untitled Feature",
      description: doc.description || doc.title || "",
      sourcePath: doc.sourcePath,
      contentHash: doc.contentHash,
      targetUrl: doc.targetUrl,
      targetUrls: doc.targetUrls,
      scenarios: doc.sections,
      tags: tags.length > 0 ? [...new Set(tags)] : ["gherkin"],
      language: doc.language,
      createdAt: new Date().toISOString(),
    });
  }
}
