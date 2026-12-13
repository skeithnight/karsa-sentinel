import { promises as fs } from "node:fs";
import path from "node:path";
import type { CrawlOptions, IAIProvider } from "../../core/contracts/index.js";
import type { ExecutionResult, RepairAttempt, TestExecutionRecord } from "../../core/schemas/index.js";
import type { SentinelEventBus } from "../../core/events/index.js";
import { assertInsideWorkspace, validateSelectorGrammar } from "../../core/security/index.js";
import { TestRunner, type RunnerOptions } from "../../execution/runner/index.js";
import { TestReporter, type ReportOutputPaths } from "../../execution/reporter/index.js";
import { FailureAnalyzer } from "../../execution/failure-analysis/index.js";
import { RepairAgent } from "../repair/index.js";
import { ApplicationMemory } from "../../memory/application/index.js";
import { getAIProvider } from "../../providers/router/index.js";
import { logger } from "../../core/logger/index.js";

export type RepairMode = "off" | "suggest" | "apply";

export interface ExecuteAndReportOptions extends RunnerOptions {
  repairMode?: RepairMode;
  enableRepair?: boolean; // legacy boolean alias: true -> "apply", false -> "off"
  maxAttempts?: number;
  storageState?: string;
  extraHTTPHeaders?: Record<string, string>;
  reportFormats?: Array<"json" | "junit" | "html">;
  reportDir?: string;
  provider?: IAIProvider;
  events?: SentinelEventBus;
}

/**
 * Extracts a broken Playwright selector from error output, properly handling double/single quotes
 * inside attribute selectors such as `waiting for locator('[data-test="submit-order"]')` or `getByTestId('submit-order')`.
 */
export function extractFailedSelector(errorText: string): { selector: string; rawCall?: string } | null {
  // 1. Playwright locator('...') or locator("...") with nested quotes handled
  const singleWrapped = errorText.match(/waiting for locator\('([^']+)'\)|locator\('([^']+)'\)/);
  if (singleWrapped) {
    const sel = (singleWrapped[1] || singleWrapped[2] || "").trim();
    if (sel) return { selector: sel };
  }
  const doubleWrapped = errorText.match(/waiting for locator\("([^"]+)"\)|locator\("([^"]+)"\)/);
  if (doubleWrapped) {
    const sel = (doubleWrapped[1] || doubleWrapped[2] || "").trim();
    if (sel) return { selector: sel };
  }
  // 2. getByTestId('...') / getByTestId("...")
  const testIdMatch = errorText.match(/getByTestId\(['"]([^'"]+)['"]\)/);
  if (testIdMatch) {
    const val = testIdMatch[1].trim();
    const attr = process.env.SENTINEL_TEST_ID_ATTR || "data-test";
    return { selector: `[${attr}="${val}"]`, rawCall: testIdMatch[0] };
  }
  // 3. Explicit "Locator: ..." line
  const lineMatch = errorText.match(/Locator:\s*([^\r\n]+)/);
  if (lineMatch) {
    const raw = lineMatch[1].trim();
    const inner = raw.match(/^locator\((['"])(.*)\1\)$/);
    return { selector: inner ? inner[2] : raw };
  }
  return null;
}

/**
 * Production-Safe ExecutionAgent:
 * - Self-repair is OPT-IN (`repairMode` defaults to `"off"`, supporting `"suggest"` diff-only and `"apply"` transactional patch).
 * - Strictly gated by `FailureAnalyzer`: repairs ONLY when `diagnosis.safeToAutoRepair === true` (`LOCATOR_DRIFT` | `LOCATOR_AMBIGUOUS`).
 * - Never masks `APP_DEFECT_OR_ASSERTION`, `NETWORK_API_ERROR`, `ENV_INFRA_ERROR`, or `TEST_CODE_BUG`.
 * - Workspace-jails every file edit (`assertInsideWorkspace`), patches a single scoped occurrence (never blind `replaceAll`),
 *   and AUTOMATICALLY ROLLS BACK the file if targeted re-run fails!
 */
export class ExecutionAgent {
  private readonly runner: TestRunner;
  private readonly reporter: TestReporter;
  private readonly analyzer: FailureAnalyzer;
  private readonly appMemory: ApplicationMemory;
  private readonly defaultProvider?: IAIProvider;
  private readonly events?: SentinelEventBus;

  constructor(deps: { provider?: IAIProvider; events?: SentinelEventBus; appMemory?: ApplicationMemory } = {}) {
    this.runner = new TestRunner();
    this.reporter = new TestReporter();
    this.analyzer = new FailureAnalyzer();
    this.appMemory = deps.appMemory ?? new ApplicationMemory();
    this.defaultProvider = deps.provider;
    this.events = deps.events;
  }

  async executeAndReport(
    testPath?: string,
    options: ExecuteAndReportOptions = {}
  ): Promise<ExecutionResult & { reportPaths?: ReportOutputPaths }> {
    const cwd = path.resolve(options.cwd || process.cwd());
    const repairMode: RepairMode =
      options.repairMode ?? (options.enableRepair === true ? "apply" : "off");
    const maxAttempts = options.maxAttempts ?? (Number.parseInt(process.env.MAX_REPAIR_ATTEMPTS || "2", 10) || 2);
    const events = options.events ?? this.events;

    let currentResult = await this.runner.runTests(testPath, options);
    const repairAttempts: RepairAttempt[] = [];

    if (currentResult.exitReason === "NO_TESTS") {
      logger.warn(`No tests found for "${testPath || cwd}". Run "karsa-sentinel generate <spec>" first.`);
    }

    if (!currentResult.passed && repairMode !== "off" && currentResult.tests.length > 0) {
      const provider = options.provider ?? this.defaultProvider ?? getAIProvider();
      const repairAgent = new RepairAgent(provider);
      const crawlOpts: CrawlOptions = {
        storageState: options.storageState,
        extraHTTPHeaders: options.extraHTTPHeaders,
        testIdAttribute: options.testIdAttribute,
        timeoutMs: options.timeoutMs ?? 15000,
      };

      let attempt = 0;
      while (!currentResult.passed && attempt < maxAttempts) {
        const failedTest = currentResult.tests.find((t) => t.status === "failed" || t.status === "timedOut");
        if (!failedTest) break;

        const diagnosis = failedTest.diagnosis ?? this.analyzer.diagnose(failedTest.error || currentResult.output);

        // HARD SAFETY GATE: Refuse repair on non-locator failures (app bugs, HTTP 500, code bugs, overlays)
        if (!diagnosis.safeToAutoRepair) {
          logger.info(
            `🛡️  Self-repair blocked for "${failedTest.title}": category=${diagnosis.category} (not safe to auto-repair).`
          );
          repairAttempts.push({
            attempt: attempt + 1,
            file: failedTest.file || testPath || "unknown",
            beforeSelector: "",
            afterSelector: "",
            diagnosisCategory: diagnosis.category,
            validationStatus: "skipped",
            outcome: "blocked",
            reason: diagnosis.rootCause,
          });
          break;
        }

        attempt++;
        const extracted = extractFailedSelector(failedTest.error || failedTest.errorStack || currentResult.output);
        if (!extracted) {
          logger.debug("REPAIR:NO_SELECTOR", "Could not extract failing selector from structured error");
          break;
        }

        const targetFile = await this.resolveTargetFile(cwd, failedTest, testPath, extracted.selector);
        if (!targetFile) {
          logger.debug("REPAIR:NO_FILE", `Could not locate workspace file containing "${extracted.selector}"`);
          break;
        }

        const routeUrl = this.inferFailingUrl(failedTest, options.baseUrl || process.env.BASE_URL);
        if (!routeUrl) {
          logger.warn("Self-repair requires a target URL (--url or BASE_URL) to live-validate replacement selectors.");
          break;
        }

        const errorContextMd = await repairAgent.readErrorContext(failedTest.artifacts.errorContext);
        const liveState = await repairAgent.inspectAndValidate(routeUrl, undefined, crawlOpts);
        const cachedElements = liveState.elements.length > 0 ? liveState.elements : await this.appMemory.getElements(routeUrl);

        // Tier 1: Deterministic live/cached similarity candidate
        let proposed = repairAgent.findRepairCandidate(extracted.selector, cachedElements);
        let validated = false;

        if (proposed) {
          const check = await repairAgent.validateLocatorOnPage(routeUrl, proposed, crawlOpts);
          validated = check.isValid;
          if (!validated) proposed = undefined;
        }

        // Tier 2: Structured LLM proposal with live ARIA snapshot + error-context.md
        if (!proposed) {
          const aiProposal = await repairAgent.proposeWithAI({
            failedSelector: extracted.selector,
            errorOutput: failedTest.error || "",
            pageUrl: routeUrl,
            ariaSnapshot: errorContextMd || liveState.ariaSnapshot,
            candidateElements: cachedElements,
          });
          if (aiProposal) {
            const check = await repairAgent.validateLocatorOnPage(routeUrl, aiProposal, crawlOpts);
            if (check.isValid) {
              proposed = aiProposal;
              validated = true;
            }
          }
        }

        if (!proposed || !validated || proposed === extracted.selector) {
          logger.info(`⚠️  No live-validated repair candidate found for "${extracted.selector}".`);
          break;
        }

        const grammar = validateSelectorGrammar(proposed);
        if (!grammar.valid) break;

        events?.emit("repair:proposed", {
          file: targetFile,
          before: extracted.selector,
          after: proposed,
          validated,
        });

        const patchPlan = await this.planScopedPatch(targetFile, extracted.selector, proposed, failedTest.line);
        if (!patchPlan) break;

        const diff = repairAgent.buildUnifiedDiff(
          path.relative(cwd, targetFile),
          patchPlan.beforeLine,
          patchPlan.afterLine,
          patchPlan.lineNumber
        );

        // Suggest mode: record diff without mutating source files
        if (repairMode === "suggest") {
          repairAttempts.push({
            attempt,
            file: path.relative(cwd, targetFile),
            beforeSelector: extracted.selector,
            afterSelector: proposed,
            diagnosisCategory: diagnosis.category,
            validationStatus: "validated",
            outcome: "suggested",
            diff,
          });
          await this.saveRepairLog(cwd, repairAttempts);
          break;
        }

        // Apply mode: Transactional patch + targeted re-run + automatic rollback on failure!
        const originalContent = patchPlan.originalContent;
        await fs.writeFile(targetFile, patchPlan.updatedContent, "utf-8");
        events?.emit("repair:applied", { file: targetFile, diff });

        const rerun = await this.runner.runTests(testPath, options);
        if (rerun.passed || rerun.failedTests < currentResult.failedTests) {
          repairAttempts.push({
            attempt,
            file: path.relative(cwd, targetFile),
            beforeSelector: extracted.selector,
            afterSelector: proposed,
            diagnosisCategory: diagnosis.category,
            validationStatus: "validated",
            outcome: "healed",
            diff,
          });
          currentResult = rerun;
        } else {
          // AUTO-ROLLBACK: Restore original file verbatim so broken patches never pollute the repo!
          await fs.writeFile(targetFile, originalContent, "utf-8");
          events?.emit("repair:rolled_back", {
            file: targetFile,
            reason: "Post-patch re-run did not resolve failure; original file restored.",
          });
          repairAttempts.push({
            attempt,
            file: path.relative(cwd, targetFile),
            beforeSelector: extracted.selector,
            afterSelector: proposed,
            diagnosisCategory: diagnosis.category,
            validationStatus: "validated",
            outcome: "rolled_back",
            diff,
            reason: "Re-run failed after patch; automatically rolled back.",
          });
          await this.saveRepairLog(cwd, repairAttempts);
          break;
        }
      }

      if (repairAttempts.length > 0) {
        await this.saveRepairLog(cwd, repairAttempts);
      }
    }

    currentResult.repairAttempts = repairAttempts;

    let reportPaths: ReportOutputPaths | undefined;
    if (options.reportDir || (options.reportFormats && options.reportFormats.length > 0)) {
      const reportDir = assertInsideWorkspace(cwd, options.reportDir || path.join(cwd, "sentinel-reports"));
      const canonical = this.reporter.buildCanonicalReport(currentResult, {
        baseUrl: options.baseUrl || process.env.BASE_URL,
        telemetry: (options.provider ?? this.defaultProvider)?.getTelemetry?.(),
      });
      reportPaths = await this.reporter.writeReports(canonical, reportDir, options.reportFormats || ["json", "junit", "html"]);
    }

    logger.info(this.reporter.formatSummary(currentResult, reportPaths));

    return { ...currentResult, reportPaths };
  }

  private async resolveTargetFile(
    cwd: string,
    failedTest: TestExecutionRecord,
    testPath: string | undefined,
    selector: string
  ): Promise<string | null> {
    const candidates: string[] = [];

    if (failedTest.file) {
      candidates.push(path.isAbsolute(failedTest.file) ? failedTest.file : path.resolve(cwd, failedTest.file));
    }
    if (testPath && /\.[jt]s$/.test(testPath)) {
      candidates.push(path.isAbsolute(testPath) ? testPath : path.resolve(cwd, testPath));
    }

    for (const candidate of candidates) {
      try {
        const jailed = assertInsideWorkspace(cwd, candidate);
        const content = await fs.readFile(jailed, "utf-8");
        if (content.includes(selector)) return jailed;
      } catch {
        // out of workspace or unreadable
      }
    }

    // Fallback search inside workspace-jailed directories
    const searchDirs = ["src/pages", "src/steps", "generated"].map((d) => path.join(cwd, d));
    for (const dir of searchDirs) {
      try {
        const entries = await fs.readdir(dir);
        for (const f of entries) {
          if (!f.endsWith(".ts")) continue;
          const jailed = assertInsideWorkspace(cwd, path.join(dir, f));
          const content = await fs.readFile(jailed, "utf-8");
          if (content.includes(selector)) return jailed;
        }
      } catch {
        // directory may not exist
      }
    }

    return null;
  }

  private inferFailingUrl(failedTest: TestExecutionRecord, fallbackBaseUrl?: string): string | undefined {
    const text = `${failedTest.error || ""}\n${failedTest.errorStack || ""}`;
    const urlMatch = text.match(/https?:\/\/[^\s"'`)]+/);
    return urlMatch?.[0] || fallbackBaseUrl;
  }

  private async planScopedPatch(
    filePath: string,
    beforeSelector: string,
    afterSelector: string,
    hintLine?: number
  ): Promise<{ originalContent: string; updatedContent: string; beforeLine: string; afterLine: string; lineNumber: number } | null> {
    const originalContent = await fs.readFile(filePath, "utf-8");
    const lines = originalContent.split("\n");

    // Prefer line closest to stack-trace hintLine instead of blind replaceAll
    let matchIdx = -1;
    let bestDist = Number.POSITIVE_INFINITY;

    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes(beforeSelector)) {
        const dist = hintLine ? Math.abs(i + 1 - hintLine) : i;
        if (dist < bestDist) {
          bestDist = dist;
          matchIdx = i;
        }
      }
    }

    if (matchIdx === -1) return null;

    const beforeLine = lines[matchIdx];
    const afterLine = beforeLine.replace(beforeSelector, afterSelector);
    if (beforeLine === afterLine) return null;

    const updatedLines = [...lines];
    updatedLines[matchIdx] = afterLine;

    return {
      originalContent,
      updatedContent: updatedLines.join("\n"),
      beforeLine,
      afterLine,
      lineNumber: matchIdx + 1,
    };
  }

  private async saveRepairLog(cwd: string, attempts: RepairAttempt[]): Promise<void> {
    try {
      const repairsDir = assertInsideWorkspace(cwd, path.join(cwd, ".sentinel", "repairs"));
      await fs.mkdir(repairsDir, { recursive: true });
      const logPath = path.join(repairsDir, `repair-${Date.now()}.json`);
      await fs.writeFile(logPath, JSON.stringify({ schemaVersion: 1, attempts }, null, 2), "utf-8");
    } catch {
      // non-fatal audit write
    }
  }
}
