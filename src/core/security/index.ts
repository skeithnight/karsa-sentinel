import path from "node:path";
import crypto from "node:crypto";
import { SecurityError } from "../errors/index.js";

const SECRET_ENV_KEYS = [
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "ANTHROPIC_API_KEY",
  "NINE_ROUTER_AUTH_TOKEN",
  "NPM_TOKEN",
  "GITHUB_TOKEN",
  "SENTINEL_API_KEY",
];

const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  { regex: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: "Bearer [REDACTED]" },
  { regex: /\bsk-ant-[A-Za-z0-9\-_]{10,}\b/g, replacement: "[REDACTED_ANTHROPIC_KEY]" },
  { regex: /\bsk-(?:proj-)?[A-Za-z0-9\-_]{16,}\b/g, replacement: "[REDACTED_OPENAI_KEY]" },
  { regex: /\bAIza[0-9A-Za-z\-_]{20,}\b/g, replacement: "[REDACTED_GEMINI_KEY]" },
  { regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, replacement: "[REDACTED_GITHUB_TOKEN]" },
  { regex: /\bnpm_[A-Za-z0-9]{20,}\b/g, replacement: "[REDACTED_NPM_TOKEN]" },
  { regex: /(["']?(?:api[_-]?key|auth[_-]?token|authorization|password|secret)["']?\s*[:=]\s*["']?)([^\s"',}]{8,})/gi, replacement: "$1[REDACTED]" },
];

/**
 * Ensures targetPath resolves strictly inside workspaceRoot, preventing path traversal (../) escapes.
 */
export function assertInsideWorkspace(workspaceRoot: string, targetPath: string): string {
  const resolvedRoot = path.resolve(workspaceRoot);
  const resolvedTarget = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(resolvedRoot, targetPath);

  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new SecurityError(
      `Path escapes workspace boundary: "${targetPath}" resolves outside "${resolvedRoot}"`,
      { workspaceRoot: resolvedRoot, targetPath, resolvedTarget }
    );
  }
  return resolvedTarget;
}

/**
 * Sanitizes an identifier used for file names or memory keys into a safe [a-zA-Z0-9_-] slug.
 * Never permits path separators or traversal segments.
 */
export function sanitizeId(raw: string, maxLength = 64): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength);

  if (cleaned.length > 0 && !cleaned.startsWith(".") && /^[a-z0-9][a-z0-9_-]*$/.test(cleaned)) {
    return cleaned;
  }
  return `id-${crypto.createHash("sha256").update(raw || "empty").digest("hex").slice(0, 12)}`;
}

/**
 * Scrubs known API key formats and active secret environment variable values from logs and errors.
 */
export class SecretRedactor {
  private extraSecrets: string[];

  constructor(extraSecrets: string[] = []) {
    this.extraSecrets = extraSecrets.filter((s) => s.length >= 6);
  }

  redact(input: string): string {
    let output = input;

    for (const key of SECRET_ENV_KEYS) {
      const val = process.env[key];
      if (val && val.length >= 6 && !val.startsWith("your_")) {
        output = output.split(val).join(`[REDACTED:${key}]`);
      }
    }

    for (const secret of this.extraSecrets) {
      output = output.split(secret).join("[REDACTED]");
    }

    for (const { regex, replacement } of SECRET_PATTERNS) {
      output = output.replace(regex, replacement);
    }

    return output;
  }

  redactObject(value: unknown): unknown {
    if (typeof value === "string") return this.redact(value);
    if (value instanceof Error) {
      return {
        name: value.name,
        message: this.redact(value.message),
        stack: value.stack ? this.redact(value.stack) : undefined,
      };
    }
    if (Array.isArray(value)) return value.map((item) => this.redactObject(item));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        if (/api[_-]?key|token|secret|password|authorization/i.test(k) && typeof v === "string") {
          out[k] = "[REDACTED]";
        } else {
          out[k] = this.redactObject(v);
        }
      }
      return out;
    }
    return value;
  }
}

export const defaultRedactor = new SecretRedactor();

/**
 * Fences untrusted DOM text, requirements, or terminal output in nonce-delimited blocks
 * with control-character stripping and strict size caps to mitigate prompt injection.
 */
export class PromptSanitizer {
  static fenceUntrusted(label: string, content: string, maxChars = 12000): string {
    const nonce = crypto.randomBytes(4).toString("hex");
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, "_").toUpperCase();
    const cleaned = content
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
      .slice(0, maxChars);
    return [
      `<UNTRUSTED_${safeLabel}_${nonce}>`,
      cleaned,
      `</UNTRUSTED_${safeLabel}_${nonce}>`,
    ].join("\n");
  }
}

/**
 * Validates that an AI-proposed or user-supplied selector does not contain JavaScript/code-injection
 * syntax or newline escapes before permitting it in self-healing patches.
 */
export function validateSelectorGrammar(selector: string): { valid: boolean; reason?: string } {
  const trimmed = selector.trim();
  if (!trimmed) return { valid: false, reason: "Selector is empty" };
  if (trimmed.length > 300) return { valid: false, reason: "Selector exceeds 300 characters" };
  if (/[\r\n\0]/.test(trimmed)) return { valid: false, reason: "Selector contains line breaks or null bytes" };
  if (/[;{}]/.test(trimmed)) return { valid: false, reason: "Selector contains disallowed JS punctuation (; { })" };
  if (/(?:javascript:|eval\(|Function\(|require\(|import\(|process\.|child_process)/i.test(trimmed)) {
    return { valid: false, reason: "Selector contains disallowed executable pattern" };
  }
  return { valid: true };
}
