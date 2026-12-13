import { promises as fs } from "node:fs";
import path from "node:path";
import type { CrawlOptions, IAIProvider, SentinelPlugin } from "../../core/contracts/index.js";
import type {
  BDDFeature,
  NormalizedDocument,
  Requirement,
  TelemetrySummary,
  TestCase,
  UIElement,
  VerifiedTraceIR,
} from "../../core/schemas/index.js";
import type { SentinelConfig, SentinelUserConfig } from "../../core/config/index.js";
import { loadSentinelConfig } from "../../core/config/index.js";
import { SentinelEventBus } from "../../core/events/index.js";
import { Pipeline } from "../../core/pipeline/index.js";
import { DocumentParserRegistry } from "../../documents/parser/index.js";
import { BDDGenerator } from "../../generators/bdd/index.js";
import { ProjectGenerator, type GeneratedArtifacts } from "../../generators/project/index.js";
import { ExplorerAgent } from "../explorer/index.js";
import { RequirementMemory } from "../../memory/requirements/index.js";
import { ApplicationMemory } from "../../memory/application/index.js";
import { AutomationMemory } from "../../memory/automation/index.js";
import { ResolutionMemory } from "../../memory/resolutions/index.js";
import { FileMemoryStore } from "../../memory/store/index.js";
import { getAIProvider } from "../../providers/router/index.js";
import { logger } from "../../core/logger/index.js";

export interface OrchestratorOptions {
  targetUrl?: string;
  outputDir?: string;
  baseDir?: string;
  mode?: "enterprise" | "standalone";
  exploreMode?: "live" | "static";
  skipCrawl?: boolean;
  force?: boolean;
  dryRun?: boolean;
  storageState?: string;
  extraHTTPHeaders?: Record<string, string>;
  testIdAttribute?: string;
  policy?: "strict" | "warn";
  moduleFormat?: "auto" | "esm" | "cjs";
  config?: SentinelConfig;
}

export interface OrchestratorResult {
  requirement: Requirement;
  testCases: TestCase[];
  feature: BDDFeature;
  discoveredElements: UIElement[];
  traceIR?: VerifiedTraceIR;
  artifacts: GeneratedArtifacts;
  telemetry?: TelemetrySummary;
  skipped?: boolean;
}

export interface CreateSentinelOptions {
  cwd?: string;
  configPath?: string;
  envProfile?: string;
  config?: Partial<SentinelUserConfig>;
  provider?: IAIProvider;
  plugins?: SentinelPlugin[];
  events?: SentinelEventBus;
}

interface PipelineState {
  docPath: string;
  rawContent: string;
  normalizedDoc?: NormalizedDocument;
  requirement?: Requirement;
  previousRequirementId?: string;
  cachedResult?: OrchestratorResult;
  testCases?: TestCase[];
  feature?: BDDFeature;
  traceIR?: VerifiedTraceIR;
  discoveredElements: UIElement[];
  artifacts?: GeneratedArtifacts;
}

/**
 * Unified, Event-Driven, Pipeline-Backed SentinelOrchestrator.
 *
 * Implements the 3-Pass Execute-then-Compile architecture:
 * - Pass 1 (Ingest): Markdown / .feature / .csv (EN + ID) -> NormalizedDocument -> Requirement (AI fallback only for freeform PRDs)
 * - Pass 2 (Verify): Live ScenarioDriver (ARIA + DOM + storageState) OR static crawl -> VerifiedTraceIR
 * - Pass 3 (Compile): Pure strict-TS ProjectGenerator -> .feature + Route POMs + idempotent fixtures + collision-free steps
 */
export class SentinelOrchestrator {
  private readonly provider: IAIProvider;
  private readonly parserRegistry: DocumentParserRegistry;
  private readonly bddGen: BDDGenerator;
  private readonly projectGen: ProjectGenerator;
  private readonly explorer: ExplorerAgent;
  private readonly reqMemory: RequirementMemory;
  private readonly appMemory: ApplicationMemory;
  private readonly autoMemory: AutomationMemory;
  private readonly resMemory: ResolutionMemory;
  private readonly events: SentinelEventBus;
  private readonly plugins: SentinelPlugin[];
  private readonly config?: SentinelConfig;

  constructor(
    provider?: IAIProvider,
    deps: {
      config?: SentinelConfig;
      events?: SentinelEventBus;
      plugins?: SentinelPlugin[];
      memoryRoot?: string;
    } = {}
  ) {
    this.config = deps.config;
    this.plugins = deps.plugins ?? [];
    this.events = deps.events ?? new SentinelEventBus();

    const pluginProvider = this.plugins.find((p) => p.provider)?.provider;
    this.provider =
      provider ??
      pluginProvider ??
      getAIProvider({
        provider: this.config?.ai.provider,
        model: this.config?.ai.model,
        fastModel: this.config?.ai.fastModel,
        strongModel: this.config?.ai.strongModel,
        baseUrl: this.config?.ai.baseUrl,
        timeoutMs: this.config?.ai.timeoutMs,
        maxRetries: this.config?.ai.maxRetries,
      });

    const pluginParsers = this.plugins.flatMap((p) => p.parsers ?? []);
    this.parserRegistry = new DocumentParserRegistry(pluginParsers);

    const store =
      this.plugins.find((p) => p.memoryStore)?.memoryStore ??
      new FileMemoryStore(
        deps.memoryRoot ||
          path.join(process.cwd(), this.config?.dirs.cache || ".sentinel", "memory")
      );

    this.bddGen = new BDDGenerator();
    this.projectGen = new ProjectGenerator();
    this.explorer = new ExplorerAgent();
    this.reqMemory = new RequirementMemory(store);
    this.appMemory = new ApplicationMemory(store);
    this.autoMemory = new AutomationMemory(store);
    this.resMemory = new ResolutionMemory(store);
  }

  getEventBus(): SentinelEventBus {
    return this.events;
  }

  async run(docPath: string, options: OrchestratorOptions = {}): Promise<OrchestratorResult> {
    const cfg = options.config ?? this.config;
    const baseDir = path.resolve(options.baseDir || process.cwd());
    const outputDir = options.outputDir || cfg?.dirs.output || "generated";
    const mode = options.mode || cfg?.mode || "enterprise";
    const exploreMode = options.skipCrawl ? "skipped" : options.exploreMode || cfg?.exploreMode || "live";
    const dryRun = options.dryRun ?? false;
    const force = options.force ?? false;
    const policy = options.policy || cfg?.resolution.policy || "strict";
    const testIdAttr = options.testIdAttribute || cfg?.testIdAttribute || "data-test";

    const rawContent = await fs.readFile(docPath, "utf-8");

    const pipeline = new Pipeline<PipelineState, PipelineState>(this.events)
      // ── Pass 1: Document Ingest & Cache Check ────────────────────────
      .addStep({
        name: "ingest",
        execute: async (state) => {
          const normalized = await this.parserRegistry.normalize(state.docPath, state.rawContent);
          let requirement = await this.parserRegistry.parse(state.docPath, state.rawContent);

          // Freeform PRD fallback: invoke AI extractor ONLY when structured scenarios were not found
          if (requirement.scenarios.length === 0 && this.provider.name !== "mock") {
            logger.debug("ORCHESTRATOR:PRD_AI", `No explicit scenarios found in ${state.docPath}; using AI extractor`);
            requirement = await this.provider.extractRequirement(normalized);
          }

          if (options.targetUrl) {
            requirement.targetUrl = options.targetUrl;
          } else if (!requirement.targetUrl && cfg?.baseUrl) {
            requirement.targetUrl = cfg.baseUrl;
          }

          const change = await this.reqMemory.hasChanged(requirement);
          const previousId = change.previous?.id ?? requirement.id;

          if (!force && !dryRun && !change.changed) {
            const cached = await this.autoMemory.getValidCachedArtifact({
              requirementId: previousId,
              contentHash: requirement.contentHash || change.currentFingerprint,
              mode,
              outputDir: mode === "enterprise" ? baseDir : path.resolve(baseDir, outputDir),
            });
            if (cached) {
              const feature = this.bddGen.generateFeature(requirement.title, cached.testCases, {
                description: requirement.description,
                targetUrl: requirement.targetUrl,
                tags: requirement.tags,
              });
              state.cachedResult = {
                requirement,
                testCases: cached.testCases,
                feature,
                discoveredElements: [],
                artifacts: {
                  featureFile: cached.featureFile,
                  specFile: cached.specFile,
                  pageObjectFile: cached.pageObjectFiles[0],
                  pageObjectFiles: cached.pageObjectFiles,
                  stepFile: cached.stepFiles[0],
                  fixtureFile: cached.fixtureFile,
                  plannedFiles: [],
                  dryRun: false,
                },
                telemetry: this.provider.getTelemetry?.(),
                skipped: true,
              };
            }
          }

          state.normalizedDoc = normalized;
          state.requirement = requirement;
          state.previousRequirementId = previousId;
          return state;
        },
      })
      // ── Pass 2: Scenario Design (Zero-LLM Fast Path for Structured Specs) ─
      .addStep({
        name: "design",
        execute: async (state) => {
          if (state.cachedResult || !state.requirement) return state;
          const req = state.requirement;

          // Deterministic fast path: if structured scenarios with Given/When/Then exist, preserve user steps verbatim!
          const structuredCases = this.extractStructuredTestCases(req);
          if (structuredCases.length > 0) {
            state.testCases = structuredCases;
          } else {
            const existingTests = state.previousRequirementId
              ? await this.autoMemory.getExistingTests(state.previousRequirementId)
              : [];
            state.testCases = await this.provider.generateTestCases({
              requirement: req,
              uiEvidence: state.discoveredElements,
              existingTests,
            });
          }

          state.feature = this.bddGen.generateFeature(req.title, state.testCases, {
            description: req.description,
            targetUrl: req.targetUrl,
            tags: req.tags,
          });
          return state;
        },
      })
      // ── Pass 3: Live Execute-then-Compile / Static Crawl Verification ─
      .addStep({
        name: "verify",
        execute: async (state) => {
          if (state.cachedResult || !state.feature || !state.requirement) return state;
          const targetUrl = options.targetUrl || state.requirement.targetUrl || cfg?.baseUrl;

          if (targetUrl) {
            for (const plugin of this.plugins) {
              await plugin.hooks?.beforeCrawl?.({ url: targetUrl });
            }
          }

          const crawlOptions: CrawlOptions = {
            storageState: options.storageState ?? cfg?.browser.storageState,
            extraHTTPHeaders: options.extraHTTPHeaders ?? cfg?.browser.extraHTTPHeaders,
            headless: cfg?.browser.headless,
            timeoutMs: cfg?.browser.timeoutMs,
            testIdAttribute: testIdAttr,
            verifyUniqueness: true,
          };

          const traceIR = await this.explorer.driveScenarioTrace(state.feature, {
            ...crawlOptions,
            exploreMode,
            targetUrl,
            provider: this.provider,
            useAiTieBreaker: cfg?.resolution.useAiTieBreaker ?? true,
            resolutionMemory: this.resMemory,
            events: this.events,
          });

          state.traceIR = traceIR;
          state.discoveredElements = traceIR.routes.flatMap((r) => r.elements);

          // Persist discovered route snapshots in ApplicationMemory
          if (!dryRun) {
            for (const route of traceIR.routes) {
              await this.appMemory.saveElements(route.pageUrl, route.elements, {
                ariaSnapshot: route.ariaSnapshot,
              });
            }
          }

          for (const plugin of this.plugins) {
            await plugin.hooks?.afterResolve?.({
              resolvedCount: traceIR.metrics.resolvedSteps,
              unresolvedCount: traceIR.metrics.unresolvedSteps,
            });
          }

          return state;
        },
      })
      // ── Pass 4: Pure Code Compilation & Artifact Emission ────────────
      .addStep({
        name: "compile",
        execute: async (state) => {
          if (state.cachedResult || !state.feature || !state.requirement) return state;
          const targetUrl = options.targetUrl || state.requirement.targetUrl || cfg?.baseUrl;

          const artifacts = await this.projectGen.generate(
            state.feature,
            path.isAbsolute(outputDir) ? outputDir : path.join(baseDir, outputDir),
            state.discoveredElements,
            {
              mode,
              targetUrl,
              baseDir,
              featuresDir: cfg?.dirs.features ? path.resolve(baseDir, cfg.dirs.features) : undefined,
              pagesDir: cfg?.dirs.pages ? path.resolve(baseDir, cfg.dirs.pages) : undefined,
              stepsDir: cfg?.dirs.steps ? path.resolve(baseDir, cfg.dirs.steps) : undefined,
              fixturesDir: cfg?.dirs.fixtures ? path.resolve(baseDir, cfg.dirs.fixtures) : undefined,
              moduleFormat: options.moduleFormat ?? cfg?.codegen.moduleFormat ?? "auto",
              policy,
              errorSelector: cfg?.codegen.errorSelector,
              titleSelector: cfg?.codegen.titleSelector,
              dryRun,
              traceIR: state.traceIR,
            }
          );

          state.artifacts = artifacts;
          this.events.emit("codegen:emitted", {
            files: artifacts.plannedFiles.map((f) => f.path),
            dryRun,
          });

          if (!dryRun) {
            await this.reqMemory.save(state.requirement);
            await this.autoMemory.saveArtifactRecord({
              requirementId: state.requirement.id,
              contentHash:
                state.requirement.contentHash || this.reqMemory.computeFingerprint(state.requirement),
              mode,
              outputDir: mode === "enterprise" ? baseDir : path.resolve(baseDir, outputDir),
              featureFile: artifacts.featureFile,
              specFile: artifacts.specFile,
              pageObjectFiles: artifacts.pageObjectFiles,
              stepFiles: artifacts.stepFile ? [artifacts.stepFile] : [],
              fixtureFile: artifacts.fixtureFile,
              testCases: state.testCases || [],
              generatedAt: new Date().toISOString(),
            });
          }

          return state;
        },
      });

    const finalState = await pipeline.run({
      docPath,
      rawContent,
      discoveredElements: [],
    });

    if (finalState.cachedResult) {
      return finalState.cachedResult;
    }

    return {
      requirement: finalState.requirement!,
      testCases: finalState.testCases!,
      feature: finalState.feature!,
      discoveredElements: finalState.discoveredElements,
      traceIR: finalState.traceIR,
      artifacts: finalState.artifacts!,
      telemetry: this.provider.getTelemetry?.(),
      skipped: false,
    };
  }

  /**
   * Preserves user-authored Given/When/Then scenarios verbatim (fixes the 1-scenario MockAI overwrite bug!).
   */
  private extractStructuredTestCases(requirement: Requirement): TestCase[] {
    const cases: TestCase[] = [];

    for (let i = 0; i < requirement.scenarios.length; i++) {
      const raw = requirement.scenarios[i];
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length < 2) continue;

      const title = lines[0].replace(/^Scenario:\s*/i, "").trim();
      const stepLines = lines.slice(1);
      const parsedSteps: TestCase["steps"] = [];

      for (const sLine of stepLines) {
        const m = sLine.match(/^(Given|When|Then|And|But)\s+(.+)$/i);
        if (!m) continue;
        const keyword = (m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()) as
          | "Given"
          | "When"
          | "Then"
          | "And"
          | "But";
        parsedSteps.push({
          stepNumber: parsedSteps.length + 1,
          keyword,
          action: m[2].trim(),
          expectedResult: "",
        });
      }

      if (parsedSteps.length > 0) {
        cases.push({
          id: `tc-${i + 1}`,
          requirementId: requirement.id,
          title,
          description: title,
          preconditions: [],
          steps: parsedSteps,
          priority: "high",
          tags: requirement.tags,
        });
      }
    }

    return cases;
  }
}

/**
 * Primary v1.0.0 SDK entry point: loads typed configuration, wires DI & plugins, and returns
 * a ready-to-use SentinelOrchestrator.
 */
export async function createSentinel(options: CreateSentinelOptions = {}): Promise<{
  config: SentinelConfig;
  orchestrator: SentinelOrchestrator;
  events: SentinelEventBus;
}> {
  const config = await loadSentinelConfig({
    cwd: options.cwd,
    configPath: options.configPath,
    envProfile: options.envProfile,
    overrides: options.config,
  });

  const events = options.events ?? new SentinelEventBus();
  const memoryRoot = path.resolve(options.cwd || process.cwd(), config.dirs.cache, "memory");
  const orchestrator = new SentinelOrchestrator(options.provider, {
    config,
    events,
    plugins: options.plugins,
    memoryRoot,
  });

  return { config, orchestrator, events };
}
