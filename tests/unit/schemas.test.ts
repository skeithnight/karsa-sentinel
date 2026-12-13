import { describe, it, expect } from "vitest";
import {
  NormalizedDocumentSchema,
  RequirementSchema,
  LocatorSpecSchema,
  UIElementSchema,
  AutomationActionSchema,
  BDDFeatureSchema,
  FailureDiagnosisSchema,
  SentinelReportSchema,
} from "../../src/index.js";

describe("Core Zod Schemas (v1.0.0)", () => {
  it("validates NormalizedDocumentSchema with defaults", () => {
    const doc = NormalizedDocumentSchema.parse({
      sourcePath: "docs/login.md",
      contentHash: "abc123",
      rawContent: "# Login",
    });
    expect(doc.schemaVersion).toBe(1);
    expect(doc.format).toBe("markdown");
    expect(doc.language).toBe("en");
  });

  it("validates RequirementSchema and rejects invalid URLs", () => {
    const valid = RequirementSchema.parse({
      id: "req-login",
      title: "Login",
      description: "Auth",
      targetUrl: "https://example.com/login",
      createdAt: new Date().toISOString(),
    });
    expect(valid.id).toBe("req-login");

    expect(() =>
      RequirementSchema.parse({
        id: "req-bad",
        title: "Bad",
        description: "Bad",
        targetUrl: "not-a-url",
        createdAt: new Date().toISOString(),
      })
    ).toThrow();
  });

  it("validates LocatorSpecSchema & UIElementSchema", () => {
    const spec = LocatorSpecSchema.parse({
      kind: "role",
      value: "Add to cart",
      role: "button",
      name: "Add to cart",
      filterText: "Sauce Labs Backpack",
      verifiedUnique: true,
    });
    const el = UIElementSchema.parse({
      id: "el-1",
      tag: "button",
      pageUrl: "http://127.0.0.1/inventory",
      locators: [{ selector: 'role=button[name="Add to cart"]', strategy: "role", confidence: 0.95, spec }],
    });
    expect(el.visible).toBe(true);
    expect(el.locators[0].spec?.filterText).toBe("Sauce Labs Backpack");
  });

  it("validates AutomationActionSchema v2, FailureDiagnosisSchema & SentinelReportSchema", () => {
    const action = AutomationActionSchema.parse({
      type: "select",
      clause: "When",
      value: "Price (low to high)",
      verifiedLive: true,
    });
    expect(action.type).toBe("select");

    const diag = FailureDiagnosisSchema.parse({
      category: "APP_DEFECT_OR_ASSERTION",
      confidence: 0.94,
      rootCause: "Price mismatch",
      suggestedAction: "Do not auto-repair",
      safeToAutoRepair: false,
    });
    expect(diag.safeToAutoRepair).toBe(false);

    const report = SentinelReportSchema.parse({
      runId: "run-001",
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      environment: { nodeVersion: "v22.0.0", platform: "darwin", sentinelVersion: "1.0.0" },
      summary: {
        passed: true,
        total: 1,
        passedCount: 1,
        failedCount: 0,
        skippedCount: 0,
        flakyCount: 0,
        repairedCount: 0,
        durationMs: 250,
      },
    });
    expect(report.schemaVersion).toBe("1.0.0");

    const feature = BDDFeatureSchema.parse({
      id: "f-1",
      title: "Auth",
      scenarios: [{ id: "s-1", title: "Login", steps: [{ keyword: "Given", text: "user opens login" }] }],
    });
    expect(feature.scenarios).toHaveLength(1);
  });
});
