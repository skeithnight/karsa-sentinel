// ── Core Schemas, Types & Contracts (SemVer v1.0.0 Public Surface) ──────
export {
  SENTINEL_SCHEMA_VERSION,
  NormalizedDocumentSchema,
  RequirementSchema,
  TestStepSchema,
  TestCaseSchema,
  LocatorSpecSchema,
  LocatorCandidateSchema,
  UIElementSchema,
  ResolutionResultSchema,
  AutomationActionTypeSchema,
  AutomationActionSchema,
  BDDStepSchema,
  BDDScenarioSchema,
  BDDFeatureSchema,
  RoutePageEvidenceSchema,
  VerifiedTraceIRSchema,
  FailureCategorySchema,
  FailureDiagnosisSchema,
  TestExecutionRecordSchema,
  RepairAttemptSchema,
  ExecutionResultSchema,
  TelemetrySummarySchema,
  SentinelReportSchema,
  createMemoryEnvelopeSchema,
  type NormalizedDocument,
  type Requirement,
  type TestStep,
  type TestCase,
  type LocatorSpec,
  type LocatorCandidate,
  type UIElement,
  type ResolutionResult,
  type AutomationActionType,
  type AutomationAction,
  type BDDStep,
  type BDDScenario,
  type BDDFeature,
  type RoutePageEvidence,
  type VerifiedTraceIR,
  type FailureCategory,
  type FailureDiagnosis,
  type TestExecutionRecord,
  type RepairAttempt,
  type ExecutionResult,
  type TelemetrySummary,
  type SentinelReport,
  type TestDesignContext,
} from "./core/schemas/index.js";

export type {
  IDocumentParser,
  IAIProvider,
  IBrowserCrawler,
  IMemoryStore,
  IPipelineStep,
  CrawlOptions,
  AmbiguityTieBreakContext,
  RepairProposalContext,
  SentinelPlugin,
  SentinelPluginHooks,
} from "./core/contracts/index.js";

// ── Config, Errors, Events, Security & Logger ───────────────────────────
export {
  SentinelConfigSchema,
  EnvironmentProfileSchema,
  defineSentinelConfig,
  loadSentinelConfig,
  type SentinelConfig,
  type SentinelUserConfig,
  type LoadConfigOptions,
} from "./core/config/index.js";

export {
  EXIT_CODES,
  SentinelError,
  ConfigError,
  ParseError,
  CrawlError,
  ProviderError,
  ResolutionError,
  ExecutionError,
  RepairError,
  SecurityError,
  type SentinelErrorCode,
  type ExitCode,
} from "./core/errors/index.js";

export { SentinelEventBus, type SentinelEventMap, type SentinelEventName } from "./core/events/index.js";
export { Pipeline } from "./core/pipeline/index.js";
export { SentinelLogger, logger, type LogLevel, type LoggerOptions } from "./core/logger/index.js";
export {
  assertInsideWorkspace,
  sanitizeId,
  SecretRedactor,
  PromptSanitizer,
  validateSelectorGrammar,
} from "./core/security/index.js";

// ── Document Parsers ────────────────────────────────────────────────────
export { DocumentParserRegistry } from "./documents/parser/index.js";
export { MarkdownRequirementParser } from "./documents/markdown/index.js";
export { GherkinFeatureParser } from "./documents/gherkin/index.js";
export { CsvRequirementParser, parseCsvRows } from "./documents/csv/index.js";

// ── Providers & Telemetry ───────────────────────────────────────────────
export { getAIProvider, type GetAIProviderOptions, type ProviderName } from "./providers/router/index.js";
export { BaseLLMProvider, extractJsonPayload, type ILLMTransport } from "./providers/base.js";
export { ResilientHttpClient } from "./providers/http.js";
export { TelemetryCollector, estimateCostUsd } from "./providers/telemetry.js";
export { OpenAIProvider } from "./providers/openai/index.js";
export { GeminiProvider } from "./providers/gemini/index.js";
export { AnthropicProvider } from "./providers/anthropic/index.js";
export { OllamaProvider } from "./providers/ollama/index.js";
export { NineRouterProvider } from "./providers/nine-router/index.js";
export { MockAIProvider } from "./providers/mock/index.js";

// ── Explorer, Driver, Locators & Resolver ───────────────────────────────
export { BrowserManager } from "./crawler/browser/index.js";
export { PageExplorer, type DiscoveryResult } from "./crawler/discovery/index.js";
export {
  LocatorGenerator,
  compileLocatorSpecToCode,
  compileTargetToPlaywrightCode,
} from "./crawler/locators/index.js";
export { ScenarioDriver, deriveRoutePageName, type ScenarioDriverOptions } from "./crawler/driver/index.js";
export { ActionResolver, type ElementMatchResult, type ResolveStepOptions } from "./resolver/action/index.js";

// ── Memory ──────────────────────────────────────────────────────────────
export { FileMemoryStore } from "./memory/store/index.js";
export { RequirementMemory, type StoredRequirement, type RequirementChangeResult } from "./memory/requirements/index.js";
export { ApplicationMemory, canonicalizeUrl, type PageSnapshot } from "./memory/application/index.js";
export { AutomationMemory, type StoredArtifactRecord } from "./memory/automation/index.js";
export { ResolutionMemory, type ResolutionOverride } from "./memory/resolutions/index.js";

// ── Code Generators ─────────────────────────────────────────────────────
export { BDDGenerator } from "./generators/bdd/index.js";
export { PageObjectGenerator, type GeneratedPageMeta } from "./generators/page-object/index.js";
export { generateBasePageContent } from "./generators/page-object/base-page.js";
export { FixtureGenerator, scanWorkspacePages, mergeFixtureEntries, type PageFixtureEntry } from "./generators/fixture/index.js";
export { StepDefinitionGenerator, scanExistingStepPatterns } from "./generators/steps/index.js";
export { PlaywrightGenerator } from "./generators/playwright/index.js";
export { ProjectGenerator, type GeneratedArtifacts, type ProjectGeneratorOptions } from "./generators/project/index.js";

// ── Execution, Failure Taxonomy & Reporting ─────────────────────────────
export { TestRunner, type RunnerOptions } from "./execution/runner/index.js";
export { FailureAnalyzer, type FailureSignals } from "./execution/failure-analysis/index.js";
export { TestReporter, type ReportOutputPaths } from "./execution/reporter/index.js";

// ── Agents & Main Entrypoint ────────────────────────────────────────────
export {
  SentinelOrchestrator,
  createSentinel,
  type OrchestratorOptions,
  type OrchestratorResult,
  type CreateSentinelOptions,
} from "./agents/orchestrator/index.js";
export { ExplorerAgent } from "./agents/explorer/index.js";
export { RepairAgent, type ValidationResult } from "./agents/repair/index.js";
export {
  ExecutionAgent,
  extractFailedSelector,
  type ExecuteAndReportOptions,
  type RepairMode,
} from "./agents/execution/index.js";
