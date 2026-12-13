import crypto from "node:crypto";
import path from "node:path";
import type { IDocumentParser } from "../../core/contracts/index.js";
import {
  NormalizedDocumentSchema,
  RequirementSchema,
  type NormalizedDocument,
  type Requirement,
} from "../../core/schemas/index.js";
import { ParseError } from "../../core/errors/index.js";
import { sanitizeId } from "../../core/security/index.js";
import { detectLanguage, extractUrls, normalizeStepLine } from "../markdown/index.js";

/**
 * RFC-4180 compliant CSV parser (handles quoted cells, embedded newlines, escaped double-quotes).
 */
export function parseCsvRows(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }

  return rows;
}

function findColumn(headers: string[], candidates: RegExp[]): number {
  for (const regex of candidates) {
    const idx = headers.findIndex((h) => regex.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

function splitCellSteps(cell: string, defaultKeyword: "Given" | "When" | "Then"): string[] {
  if (!cell.trim()) return [];
  const rawLines = cell
    .split(/\r?\n|(?:\s*;\s*)/)
    .map((l) => l.replace(/^\d+[.)]\s*/, "").replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);

  return rawLines.map((line, idx) => {
    const normalized = normalizeStepLine(line);
    if (normalized) return normalized;
    const kw = idx === 0 ? defaultKeyword : "And";
    return `${kw} ${line}`;
  });
}

/**
 * Imports manual QA test case spreadsheets exported from Excel, Google Sheets, TestRail, Qase, or TIMS.
 * Auto-detects common column names (Title/Scenario, Preconditions/Given, Steps/Action, Expected Result, URL, Tags).
 */
export class CsvRequirementParser implements IDocumentParser {
  public readonly name = "csv";

  supports(filePath: string): boolean {
    return filePath.toLowerCase().endsWith(".csv");
  }

  async normalize(filePath: string, content: string): Promise<NormalizedDocument> {
    const hash = crypto.createHash("sha256").update(content).digest("hex");
    const rows = parseCsvRows(content);
    if (rows.length < 2) {
      throw new ParseError(`CSV file "${filePath}" must contain a header row and at least one test case row.`);
    }

    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const colTitle = findColumn(headers, [/title|scenario|test\s*case|nama|skenario|name/i]);
    const colPre = findColumn(headers, [/precondition|given|prasyarat|setup/i]);
    const colSteps = findColumn(headers, [/steps?|action|langkah|when/i]);
    const colExpected = findColumn(headers, [/expected|result|hasil|then|assertion/i]);
    const colUrl = findColumn(headers, [/url|target|endpoint|page/i]);
    const colFeature = findColumn(headers, [/feature|module|category|suite|fitur/i]);

    if (colTitle === -1 && colSteps === -1) {
      throw new ParseError(
        `CSV "${filePath}" lacks recognizable columns. Expected headers such as Title/Scenario, Steps, Expected Result.`
      );
    }

    const baseName = path.basename(filePath, ".csv");
    let featureTitle = baseName.replace(/[-_]+/g, " ");
    const allUrls = new Set<string>(extractUrls(content));
    const sections: string[] = [];

    for (let r = 1; r < rows.length; r++) {
      const cells = rows[r];
      if (colFeature !== -1 && cells[colFeature] && r === 1) {
        featureTitle = cells[colFeature];
      }
      const rowUrl = colUrl !== -1 ? cells[colUrl] : "";
      if (rowUrl && /^https?:\/\//i.test(rowUrl)) {
        allUrls.add(rowUrl);
      }

      const title = (colTitle !== -1 ? cells[colTitle] : "") || `Test Case ${r}`;
      const steps: string[] = [];

      if (rowUrl && /^https?:\/\//i.test(rowUrl)) {
        steps.push(`Given user navigates to "${rowUrl}"`);
      }
      if (colPre !== -1 && cells[colPre]) {
        steps.push(...splitCellSteps(cells[colPre], "Given"));
      }
      if (colSteps !== -1 && cells[colSteps]) {
        steps.push(...splitCellSteps(cells[colSteps], "When"));
      }
      if (colExpected !== -1 && cells[colExpected]) {
        steps.push(...splitCellSteps(cells[colExpected], "Then"));
      }

      if (steps.length > 0) {
        sections.push(`${title}\n${steps.join("\n")}`);
      } else {
        sections.push(title);
      }
    }

    const urlList = [...allUrls];

    return NormalizedDocumentSchema.parse({
      schemaVersion: 1,
      sourcePath: filePath,
      format: "csv",
      contentHash: hash,
      rawContent: content,
      title: featureTitle,
      description: `Imported ${sections.length} manual test case(s) from ${path.basename(filePath)}`,
      targetUrl: urlList[0],
      targetUrls: urlList,
      language: detectLanguage(content),
      sections,
      metadata: {
        rowCount: String(rows.length - 1),
      },
    });
  }

  async parse(filePath: string, content: string): Promise<Requirement> {
    const doc = await this.normalize(filePath, content);
    const slugId = sanitizeId(path.basename(filePath, ".csv") || doc.title || "csv-import");

    return RequirementSchema.parse({
      id: `req-${slugId}`,
      title: doc.title || "Imported Test Suite",
      description: doc.description || "",
      sourcePath: doc.sourcePath,
      contentHash: doc.contentHash,
      targetUrl: doc.targetUrl,
      targetUrls: doc.targetUrls,
      scenarios: doc.sections,
      tags: ["csv-import"],
      language: doc.language,
      createdAt: new Date().toISOString(),
    });
  }
}
