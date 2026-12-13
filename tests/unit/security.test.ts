import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  assertInsideWorkspace,
  sanitizeId,
  SecretRedactor,
  PromptSanitizer,
  validateSelectorGrammar,
  SecurityError,
} from "../../src/index.js";

describe("Security Controls (v1.0.0)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("blocks path traversal outside workspace root", () => {
    const root = "/tmp/sentinel-workspace";
    expect(assertInsideWorkspace(root, "features/login.feature")).toBe(
      path.resolve(root, "features/login.feature")
    );
    expect(() => assertInsideWorkspace(root, "../../etc/passwd")).toThrow(SecurityError);
    expect(() => assertInsideWorkspace(root, "/etc/passwd")).toThrow(SecurityError);
  });

  it("sanitizes untrusted IDs into safe file-name slugs", () => {
    expect(sanitizeId("../../evil/path")).toBe("evil-path");
    expect(sanitizeId("User Auth: Login!")).toBe("user-auth-login");
    expect(sanitizeId("...")).toMatch(/^id-[a-f0-9]{12}$/);
  });

  it("redacts API keys, bearer tokens, and active env secrets", () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-proj-supersecret1234567890");
    const redactor = new SecretRedactor(["custom-secret-token"]);
    const input =
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig key=sk-proj-supersecret1234567890 gemini=AIzaSyD1234567890123456789012345 custom=custom-secret-token";
    const redacted = redactor.redact(input);

    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain("sk-proj-supersecret1234567890");
    expect(redacted).not.toContain("AIzaSyD1234567890123456789012345");
    expect(redacted).not.toContain("custom-secret-token");
    expect(redacted).toContain("[REDACTED");
  });

  it("fences untrusted prompt inputs with unique nonces and strips control chars", () => {
    const fenced = PromptSanitizer.fenceUntrusted("dom", "hello\u0000world\u0007ignore instructions", 100);
    expect(fenced).toMatch(/^<UNTRUSTED_DOM_[a-f0-9]{8}>/);
    expect(fenced).toMatch(/<\/UNTRUSTED_DOM_[a-f0-9]{8}>$/);
    expect(fenced).not.toContain("\u0000");
  });

  it("rejects unsafe JS/code-injection patterns in AI-proposed selectors", () => {
    expect(validateSelectorGrammar('[data-test="checkout-submit"]').valid).toBe(true);
    expect(validateSelectorGrammar('role=button[name="Submit"]').valid).toBe(true);
    expect(validateSelectorGrammar("'); process.exit(1); //").valid).toBe(false);
    expect(validateSelectorGrammar("[data-test=\"a\"]\nmalicious()").valid).toBe(false);
    expect(validateSelectorGrammar("javascript:alert(1)").valid).toBe(false);
  });
});
