import { promises as fs } from "node:fs";
import path from "node:path";

const RESERVED_TS_WORDS = new Set([
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "new",
  "null",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "as",
  "implements",
  "interface",
  "let",
  "package",
  "private",
  "protected",
  "public",
  "static",
  "yield",
  "constructor",
  "page",
  "fields",
  "navigate",
  "waitForReady",
  "getErrorMessage",
  "getTitleText",
]);

/**
 * Emits a 100% injection-safe TypeScript string literal.
 */
export function tsString(value: string): string {
  return JSON.stringify(value);
}

/**
 * Emits a safe single-line TypeScript comment (strips line breaks to prevent comment breakout).
 */
export function tsComment(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

/**
 * Emits a safe RegExp construction (`new RegExp(...)`) with escaped metacharacters to prevent
 * both syntax errors and catastrophic backtracking (ReDoS).
 */
export function tsSafeRegex(literalPattern: string, flags = "i"): string {
  const escaped = literalPattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `new RegExp(${JSON.stringify(escaped)}, ${JSON.stringify(flags)})`;
}

/**
 * Sanitizes text for Gherkin lines (strips embedded newlines).
 */
export function gherkinLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function toKebabSlug(input: string, fallback = "feature"): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || fallback;
}

export function toPascalCase(input: string, fallback = "App"): string {
  const parts = input
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return fallback;
  const joined = parts.map((p) => p[0].toUpperCase() + p.slice(1)).join("");
  return /^\d/.test(joined) ? `${fallback}${joined}` : joined;
}

export function toCamelCase(input: string, fallback = "field"): string {
  const pascal = toPascalCase(input, fallback);
  return pascal[0].toLowerCase() + pascal.slice(1);
}

/**
 * Deterministic TypeScript identifier allocator preventing duplicate class members,
 * leading digits, and collisions with reserved keywords or BasePage members.
 */
export class IdentifierAllocator {
  private used = new Set<string>();

  constructor(preReserved: string[] = []) {
    for (const r of preReserved) this.used.add(r);
  }

  allocate(rawName: string, fallback = "element"): string {
    let base = toCamelCase(rawName, fallback);
    if (!base || /^\d/.test(base)) {
      base = `${fallback}${base}`;
    }
    if (RESERVED_TS_WORDS.has(base)) {
      base = `${base}El`;
    }
    if (!this.used.has(base)) {
      this.used.add(base);
      return base;
    }
    let counter = 2;
    while (this.used.has(`${base}${counter}`)) {
      counter++;
    }
    const allocated = `${base}${counter}`;
    this.used.add(allocated);
    return allocated;
  }
}

/**
 * Detects whether a target workspace uses ESM (`"type": "module"`) or CommonJS,
 * so generated relative imports emit `.js` only in ESM projects and extensionless paths in CJS repos.
 */
export async function detectImportExtension(
  baseDir: string,
  preference: "auto" | "esm" | "cjs" = "auto"
): Promise<".js" | ""> {
  if (preference === "esm") return ".js";
  if (preference === "cjs") return "";

  try {
    const pkgPath = path.join(baseDir, "package.json");
    const raw = await fs.readFile(pkgPath, "utf-8");
    const pkg = JSON.parse(raw) as { type?: string };
    return pkg.type === "module" ? ".js" : "";
  } catch {
    return ".js";
  }
}
