import type {
  NormalizedDocument,
  Requirement,
  TestCase,
  UIElement,
  TestDesignContext,
  ResolutionCandidateSummarySchema,
} from "../schemas/index.js";
import type { z } from "zod";
import type { TelemetrySummary } from "../schemas/index.js";

export type ResolutionCandidateSummary = z.infer<typeof ResolutionCandidateSummarySchema>;

export interface IDocumentParser {
  readonly name: string;
  supports(filePath: string): boolean;
  normalize(filePath: string, content: string): Promise<NormalizedDocument>;
  parse(filePath: string, content: string): Promise<Requirement>;
}

export interface AmbiguityTieBreakContext {
  stepText: string;
  clause: "Given" | "When" | "Then";
  candidates: ResolutionCandidateSummary[];
}

export interface RepairProposalContext {
  failedSelector: string;
  errorOutput: string;
  pageUrl?: string;
  ariaSnapshot?: string;
  candidateElements?: UIElement[];
}

export interface IAIProvider {
  readonly name: string;
  extractRequirement(doc: NormalizedDocument): Promise<Requirement>;
  generateRequirements(content: string): Promise<Requirement>;
  generateTestCases(context: TestDesignContext): Promise<TestCase[]>;
  repairLocator(failedSelector: string, pageSnapshot: string, context?: RepairProposalContext): Promise<string>;
  disambiguateElement?(context: AmbiguityTieBreakContext): Promise<string | null>;
  getTelemetry?(): TelemetrySummary;
}

export interface CrawlOptions {
  storageState?: string;
  extraHTTPHeaders?: Record<string, string>;
  cookies?: Array<{ name: string; value: string; url?: string; domain?: string; path?: string }>;
  headless?: boolean;
  timeoutMs?: number;
  testIdAttribute?: string;
  verifyUniqueness?: boolean;
  waitUntil?: "domcontentloaded" | "load" | "networkidle";
}

export interface IBrowserCrawler {
  explore(url: string, options?: CrawlOptions): Promise<UIElement[]>;
  close(): Promise<void>;
}

export interface IMemoryStore {
  read<T>(namespace: string, key: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T | null>;
  write<T>(namespace: string, key: string, data: T, ttlMs?: number): Promise<void>;
  listKeys(namespace: string): Promise<string[]>;
  delete(namespace: string, key: string): Promise<void>;
  clear(namespace?: string): Promise<void>;
}

export interface IPipelineStep<TInput, TOutput> {
  readonly name: string;
  execute(input: TInput): Promise<TOutput>;
}

export interface SentinelPluginHooks {
  beforeCrawl?: (context: { url: string }) => Promise<void> | void;
  afterResolve?: (context: { resolvedCount: number; unresolvedCount: number }) => Promise<void> | void;
  beforeRepairPatch?: (context: { file: string; before: string; after: string }) => Promise<boolean> | boolean;
}

export interface SentinelPlugin {
  readonly name: string;
  parsers?: IDocumentParser[];
  provider?: IAIProvider;
  memoryStore?: IMemoryStore;
  hooks?: SentinelPluginHooks;
}
