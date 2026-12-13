import { z } from "zod";

export const SENTINEL_SCHEMA_VERSION = 1 as const;

// ── Normalized Document ─────────────────────────────────────────────────
export const NormalizedDocumentSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  sourcePath: z.string(),
  format: z.enum(["markdown", "gherkin", "csv", "text"]).default("markdown"),
  contentHash: z.string(),
  rawContent: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  targetUrl: z.string().optional(),
  targetUrls: z.array(z.string()).default([]),
  language: z.enum(["en", "id", "mixed"]).default("en"),
  sections: z.array(z.string()).default([]),
  metadata: z.record(z.string()).default({}),
});

export type NormalizedDocument = z.infer<typeof NormalizedDocumentSchema>;

// ── Requirement ─────────────────────────────────────────────────────────
export const RequirementSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  sourcePath: z.string().optional(),
  contentHash: z.string().optional(),
  targetUrl: z.string().url().optional(),
  targetUrls: z.array(z.string()).default([]),
  scenarios: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  language: z.enum(["en", "id", "mixed"]).default("en"),
  createdAt: z.string().datetime(),
});

export type Requirement = z.infer<typeof RequirementSchema>;

// ── Test Case ───────────────────────────────────────────────────────────
export const TestStepSchema = z.object({
  stepNumber: z.number().int().positive(),
  keyword: z.enum(["Given", "When", "Then", "And", "But"]).optional(),
  action: z.string(),
  expectedResult: z.string().default(""),
  data: z.record(z.string()).optional(),
});

export type TestStep = z.infer<typeof TestStepSchema>;

export const TestCaseSchema = z.object({
  id: z.string(),
  requirementId: z.string(),
  title: z.string(),
  description: z.string(),
  preconditions: z.array(z.string()).default([]),
  steps: z.array(TestStepSchema),
  priority: z.enum(["low", "medium", "high", "critical"]).default("medium"),
  tags: z.array(z.string()).default([]),
});

export type TestCase = z.infer<typeof TestCaseSchema>;

// ── Structured Locator Spec ─────────────────────────────────────────────
export const LocatorSpecSchema = z.object({
  kind: z.enum(["testId", "role", "label", "placeholder", "text", "css", "xpath"]),
  value: z.string(),
  role: z.string().optional(),
  name: z.string().optional(),
  exact: z.boolean().optional(),
  frameChain: z.array(z.string()).default([]),
  filterText: z.string().optional(),
  containerRole: z.string().optional(),
  nth: z.number().int().nonnegative().optional(),
  verifiedUnique: z.boolean().default(false),
});

export type LocatorSpec = z.infer<typeof LocatorSpecSchema>;

// ── Locator Candidate ───────────────────────────────────────────────────
export const LocatorCandidateSchema = z.object({
  selector: z.string(),
  strategy: z.enum(["role", "text", "test-id", "label", "placeholder", "css", "xpath"]),
  confidence: z.number().min(0).max(1),
  isResilient: z.boolean().default(true),
  verifiedUnique: z.boolean().default(false),
  spec: LocatorSpecSchema.optional(),
});

export type LocatorCandidate = z.infer<typeof LocatorCandidateSchema>;

// ── UI Element ──────────────────────────────────────────────────────────
export const UIElementSchema = z.object({
  id: z.string(),
  role: z.string().optional(),
  ariaRole: z.string().optional(),
  accessibleName: z.string().optional(),
  name: z.string().optional(),
  text: z.string().optional(),
  tag: z.string(),
  visible: z.boolean().default(true),
  enabled: z.boolean().default(true),
  inShadowDom: z.boolean().default(false),
  frameUrl: z.string().optional(),
  containerText: z.string().optional(),
  containerRole: z.string().optional(),
  attributes: z.record(z.string()).default({}),
  locators: z.array(LocatorCandidateSchema).default([]),
  pageUrl: z.string(),
});

export type UIElement = z.infer<typeof UIElementSchema>;

// ── Resolution Result ───────────────────────────────────────────────────
export const ResolutionCandidateSummarySchema = z.object({
  elementId: z.string(),
  label: z.string(),
  selector: z.string(),
  score: z.number(),
});

export const ResolutionResultSchema = z.object({
  status: z.enum(["resolved", "ambiguous", "unresolved"]),
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string()).default([]),
  elementId: z.string().optional(),
  candidates: z.array(ResolutionCandidateSummarySchema).default([]),
});

export type ResolutionResult = z.infer<typeof ResolutionResultSchema>;

// ── Automation Action (Intermediate Representation v2) ──────────────────
export const AutomationActionTypeSchema = z.enum([
  "navigate",
  "fill",
  "clear",
  "click",
  "dblclick",
  "select",
  "check",
  "uncheck",
  "hover",
  "press",
  "upload",
  "assert_visible",
  "assert_hidden",
  "assert_text",
  "assert_value",
  "assert_url",
  "assert_count",
  "assert_enabled",
  "wait",
  "custom",
  "unresolved",
]);

export type AutomationActionType = z.infer<typeof AutomationActionTypeSchema>;

export const AutomationActionSchema = z.object({
  type: AutomationActionTypeSchema,
  clause: z.enum(["Given", "When", "Then"]).optional(),
  pageUrl: z.string().optional(),
  target: z
    .object({
      semantic: z.string(),
      locator: z.string().optional(),
      strategy: z.string().optional(),
      scope: z.string().optional(),
      spec: LocatorSpecSchema.optional(),
    })
    .optional(),
  value: z.string().optional(),
  expected: z.string().optional(),
  comment: z.string().optional(),
  verifiedLive: z.boolean().default(false),
  resolution: ResolutionResultSchema.optional(),
});

export type AutomationAction = z.infer<typeof AutomationActionSchema>;

// ── BDD ─────────────────────────────────────────────────────────────────
export const BDDStepSchema = z.object({
  keyword: z.enum(["Given", "When", "Then", "And", "But"]),
  text: z.string(),
});

export type BDDStep = z.infer<typeof BDDStepSchema>;

export const BDDScenarioSchema = z.object({
  id: z.string(),
  title: z.string(),
  tags: z.array(z.string()).default([]),
  steps: z.array(BDDStepSchema),
});

export type BDDScenario = z.infer<typeof BDDScenarioSchema>;

export const BDDFeatureSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  targetUrl: z.string().optional(),
  tags: z.array(z.string()).default([]),
  scenarios: z.array(BDDScenarioSchema),
});

export type BDDFeature = z.infer<typeof BDDFeatureSchema>;

// ── Verified Trace IR (Execute-then-Compile Output) ─────────────────────
export const RoutePageEvidenceSchema = z.object({
  routeKey: z.string(),
  pageUrl: z.string(),
  pageName: z.string(),
  elements: z.array(UIElementSchema).default([]),
  ariaSnapshot: z.string().optional(),
});

export type RoutePageEvidence = z.infer<typeof RoutePageEvidenceSchema>;

export const VerifiedTraceIRSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  feature: BDDFeatureSchema,
  exploreMode: z.enum(["live", "static", "skipped"]),
  routes: z.array(RoutePageEvidenceSchema).default([]),
  actionsByScenario: z.record(z.array(AutomationActionSchema)).default({}),
  metrics: z.object({
    totalSteps: z.number().int().nonnegative(),
    resolvedSteps: z.number().int().nonnegative(),
    ambiguousSteps: z.number().int().nonnegative(),
    unresolvedSteps: z.number().int().nonnegative(),
    liveVerifiedSteps: z.number().int().nonnegative(),
  }),
});

export type VerifiedTraceIR = z.infer<typeof VerifiedTraceIRSchema>;

// ── Failure Taxonomy & Execution Reporting ──────────────────────────────
export const FailureCategorySchema = z.enum([
  "TEST_CODE_BUG",
  "ENV_INFRA_ERROR",
  "NETWORK_API_ERROR",
  "FLAKY_TRANSIENT",
  "LOCATOR_DRIFT",
  "LOCATOR_AMBIGUOUS",
  "ACTIONABILITY_ERROR",
  "APP_DEFECT_OR_ASSERTION",
  "UNKNOWN",
]);

export type FailureCategory = z.infer<typeof FailureCategorySchema>;

export const FailureDiagnosisSchema = z.object({
  category: FailureCategorySchema,
  confidence: z.number().min(0).max(1),
  rootCause: z.string(),
  evidence: z.array(z.string()).default([]),
  suggestedAction: z.string(),
  safeToAutoRepair: z.boolean(),
});

export type FailureDiagnosis = z.infer<typeof FailureDiagnosisSchema>;

export const TestExecutionRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  file: z.string().optional(),
  line: z.number().int().nonnegative().optional(),
  column: z.number().int().nonnegative().optional(),
  project: z.string().optional(),
  status: z.enum(["passed", "failed", "skipped", "flaky", "timedOut", "interrupted"]),
  durationMs: z.number().nonnegative(),
  retries: z.number().int().nonnegative().default(0),
  error: z.string().optional(),
  errorStack: z.string().optional(),
  diagnosis: FailureDiagnosisSchema.optional(),
  artifacts: z
    .object({
      trace: z.string().optional(),
      screenshot: z.string().optional(),
      video: z.string().optional(),
      errorContext: z.string().optional(),
    })
    .default({}),
});

export type TestExecutionRecord = z.infer<typeof TestExecutionRecordSchema>;

export const RepairAttemptSchema = z.object({
  attempt: z.number().int().positive(),
  file: z.string(),
  beforeSelector: z.string(),
  afterSelector: z.string(),
  diagnosisCategory: FailureCategorySchema,
  validationStatus: z.enum(["validated", "rejected", "skipped"]),
  outcome: z.enum(["suggested", "healed", "rolled_back", "blocked"]),
  diff: z.string().optional(),
  reason: z.string().optional(),
});

export type RepairAttempt = z.infer<typeof RepairAttemptSchema>;

export const ExecutionResultSchema = z.object({
  passed: z.boolean(),
  totalTests: z.number().int().nonnegative(),
  passedTests: z.number().int().nonnegative(),
  failedTests: z.number().int().nonnegative(),
  skippedTests: z.number().int().nonnegative().default(0),
  flakyTests: z.number().int().nonnegative().default(0),
  timedOutTests: z.number().int().nonnegative().default(0),
  durationMs: z.number().nonnegative(),
  exitCode: z.number().int().default(0),
  exitReason: z
    .enum(["OK", "TEST_FAILURE", "NO_TESTS", "CONFIG_ERROR", "BDDGEN_ERROR", "RUNNER_TIMEOUT", "PROCESS_ERROR"])
    .default("OK"),
  output: z.string(),
  stderr: z.string().default(""),
  tests: z.array(TestExecutionRecordSchema).default([]),
  failedDetails: z
    .array(
      z.object({
        title: z.string(),
        error: z.string(),
        file: z.string().optional(),
        line: z.number().int().nonnegative().optional(),
        diagnosis: FailureDiagnosisSchema.optional(),
      })
    )
    .default([]),
  repairAttempts: z.array(RepairAttemptSchema).default([]),
});

export type ExecutionResult = z.infer<typeof ExecutionResultSchema>;

// ── Telemetry & Report v1.0.0 ───────────────────────────────────────────
export const TelemetrySummarySchema = z.object({
  calls: z.number().int().nonnegative().default(0),
  promptTokens: z.number().int().nonnegative().default(0),
  completionTokens: z.number().int().nonnegative().default(0),
  cachedTokens: z.number().int().nonnegative().default(0),
  totalLatencyMs: z.number().nonnegative().default(0),
  estimatedCostUsd: z.number().nonnegative().default(0),
});

export type TelemetrySummary = z.infer<typeof TelemetrySummarySchema>;

export const SentinelReportSchema = z.object({
  schemaVersion: z.literal("1.0.0").default("1.0.0"),
  runId: z.string(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  environment: z.object({
    nodeVersion: z.string(),
    platform: z.string(),
    baseUrl: z.string().optional(),
    sentinelVersion: z.string(),
  }),
  summary: z.object({
    passed: z.boolean(),
    total: z.number().int().nonnegative(),
    passedCount: z.number().int().nonnegative(),
    failedCount: z.number().int().nonnegative(),
    skippedCount: z.number().int().nonnegative(),
    flakyCount: z.number().int().nonnegative(),
    repairedCount: z.number().int().nonnegative(),
    durationMs: z.number().nonnegative(),
  }),
  taxonomyCounts: z.record(z.number().int().nonnegative()).default({}),
  tests: z.array(TestExecutionRecordSchema).default([]),
  repairAttempts: z.array(RepairAttemptSchema).default([]),
  telemetry: TelemetrySummarySchema.optional(),
});

export type SentinelReport = z.infer<typeof SentinelReportSchema>;

// ── Memory Envelope ─────────────────────────────────────────────────────
export function createMemoryEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    schemaVersion: z.literal(1),
    updatedAt: z.string().datetime(),
    ttlMs: z.number().int().positive().optional(),
    data: dataSchema,
  });
}

// ── Test Design Context ─────────────────────────────────────────────────
export interface TestDesignContext {
  requirement: Requirement;
  uiEvidence: UIElement[];
  existingTests?: TestCase[];
}
