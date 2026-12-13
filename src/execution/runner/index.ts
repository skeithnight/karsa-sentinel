import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type { ExecutionResult, TestExecutionRecord } from "../../core/schemas/index.js";
import { FailureAnalyzer } from "../failure-analysis/index.js";
import { logger } from "../../core/logger/index.js";

export type { ExecutionResult } from "../../core/schemas/index.js";

export interface RunnerOptions {
  cwd?: string;
  mode?: "auto" | "bdd" | "standalone";
  configPath?: string;
  projects?: string[];
  workers?: number;
  retries?: number;
  grep?: string;
  shard?: string;
  headed?: boolean;
  timeoutMs?: number;
  baseUrl?: string;
  testIdAttribute?: string;
  env?: Record<string, string>;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

interface PlaywrightJsonReport {
  stats?: {
    expected?: number;
    unexpected?: number;
    flaky?: number;
    skipped?: number;
    duration?: number;
  };
  suites?: PlaywrightJsonSuite[];
}

interface PlaywrightJsonSuite {
  title?: string;
  file?: string;
  suites?: PlaywrightJsonSuite[];
  specs?: Array<{
    title: string;
    file?: string;
    line?: number;
    column?: number;
    ok?: boolean;
    tests?: Array<{
      projectName?: string;
      status?: string;
      results?: Array<{
        status?: string;
        duration?: number;
        retry?: number;
        error?: { message?: string; stack?: string };
        errors?: Array<{ message?: string; stack?: string }>;
        attachments?: Array<{ name?: string; path?: string; contentType?: string }>;
      }>;
    }>;
  }>;
}

function killProcessGroup(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    if (process.platform !== "win32") {
      process.kill(-child.pid, "SIGTERM");
      setTimeout(() => {
        try {
          if (child.pid) process.kill(-child.pid, "SIGKILL");
        } catch {
          // already terminated
        }
      }, 3000).unref();
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // ignore
    }
  }
}

function resolveBinScript(cwd: string, pkgName: string, binSubpath: string): string | null {
  try {
    const req = createRequire(path.join(cwd, "package.json"));
    const pkgJsonPath = req.resolve(`${pkgName}/package.json`);
    return path.join(path.dirname(pkgJsonPath), binSubpath);
  } catch {
    try {
      const req = createRequire(import.meta.url);
      const pkgJsonPath = req.resolve(`${pkgName}/package.json`);
      return path.join(path.dirname(pkgJsonPath), binSubpath);
    } catch {
      return null;
    }
  }
}

/**
 * Hardened TestRunner:
 * - Zero shell interpolation (`spawn(..., { shell: false })`) — immune to OS command injection
 * - Process-group teardown on timeout/abort (no zombie Chromium processes)
 * - Explicit `bddgen` pre-phase with distinct `BDDGEN_ERROR` exit reason
 * - Always captures Playwright's native JSON reporter for exact test counts, file:line, retries & attachments
 * - Ephemeral config isolation when executing standalone `.spec.ts` files inside a BDD repo
 */
export class TestRunner {
  private analyzer = new FailureAnalyzer();

  async runTests(testPath?: string, options: RunnerOptions = {}): Promise<ExecutionResult> {
    const startTime = Date.now();
    const cwd = path.resolve(options.cwd || process.cwd());
    const timeoutMs = options.timeoutMs ?? 120000;

    const isExplicitSpec = Boolean(testPath && /\.(?:spec|test)\.[jt]sx?$/i.test(testPath));
    const isBdd =
      options.mode === "bdd"
        ? true
        : options.mode === "standalone" || isExplicitSpec
          ? false
          : await this.detectBddSetup(cwd);

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-run-"));
    const jsonReportPath = path.join(tempDir, "pw-results.json");
    let ephemeralConfigPath: string | undefined;

    try {
      // Phase 1: Run bddgen explicitly when executing BDD suites
      if (isBdd) {
        const bddgenBin = resolveBinScript(cwd, "playwright-bdd", "dist/cli/index.js");
        const bddArgs = bddgenBin ? [bddgenBin] : ["bddgen"];
        const bddCmd = bddgenBin ? process.execPath : process.platform === "win32" ? "npx.cmd" : "npx";
        const bddRes = await this.spawnSafe(bddCmd, bddArgs, { cwd, timeoutMs: 30000, env: options.env });
        if (bddRes.code !== 0) {
          return {
            passed: false,
            totalTests: 0,
            passedTests: 0,
            failedTests: 1,
            skippedTests: 0,
            flakyTests: 0,
            timedOutTests: 0,
            durationMs: Date.now() - startTime,
            exitCode: bddRes.code,
            exitReason: "BDDGEN_ERROR",
            output: `${bddRes.stdout}\n${bddRes.stderr}`.trim(),
            stderr: bddRes.stderr,
            tests: [],
            failedDetails: [
              {
                title: "playwright-bdd compilation (bddgen)",
                error: (bddRes.stderr || bddRes.stdout).slice(0, 600),
                diagnosis: this.analyzer.diagnose(bddRes.stderr || bddRes.stdout),
              },
            ],
            repairAttempts: [],
          };
        }
      }

      // Phase 2: Build isolated ephemeral Playwright config for standalone spec execution
      let configPath = options.configPath;
      let resolvedSpecRealPath: string | undefined;
      if (!isBdd && !configPath && isExplicitSpec && testPath) {
        const resolvedSpec = path.isAbsolute(testPath) ? testPath : path.resolve(cwd, testPath);
        resolvedSpecRealPath = await fs.realpath(resolvedSpec).catch(() => resolvedSpec);
        const specDir = path.dirname(resolvedSpecRealPath);
        const specBaseName = path.basename(resolvedSpecRealPath);
        ephemeralConfigPath = path.join(tempDir, "sentinel.pw.config.mjs");
        const baseUrl = options.baseUrl || process.env.BASE_URL || "http://127.0.0.1:4173";
        const testIdAttr = options.testIdAttribute || process.env.SENTINEL_TEST_ID_ATTR || "data-test";
        await fs.writeFile(
          ephemeralConfigPath,
          `export default {
  testDir: ${JSON.stringify(specDir)},
  testMatch: [${JSON.stringify(specBaseName)}],
  timeout: ${Number.parseInt(process.env.PLAYWRIGHT_TIMEOUT || "30000", 10) || 30000},
  use: {
    baseURL: ${JSON.stringify(baseUrl)},
    testIdAttribute: ${JSON.stringify(testIdAttr)},
    headless: ${options.headed ? "false" : process.env.PLAYWRIGHT_HEADLESS !== "false"},
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
};\n`,
          "utf-8"
        );
        configPath = ephemeralConfigPath;
      }

      // Phase 3: Execute Playwright via spawn(shell: false) with native JSON + list reporters
      const pwCli = resolveBinScript(cwd, "@playwright/test", "cli.js");
      const cmd = pwCli ? process.execPath : process.platform === "win32" ? "npx.cmd" : "npx";
      const args: string[] = pwCli ? [pwCli, "test"] : ["playwright", "test"];

      if (configPath) {
        args.push("--config", configPath);
      }

      if (testPath && !ephemeralConfigPath && (!isBdd || !testPath.endsWith(".feature"))) {
        args.push(testPath);
      }

      args.push("--reporter=json,list");

      if (options.projects?.length) {
        for (const proj of options.projects) args.push("--project", proj);
      }
      if (options.workers !== undefined) args.push("--workers", String(options.workers));
      if (options.retries !== undefined) args.push("--retries", String(options.retries));
      if (options.grep) args.push("--grep", options.grep);
      if (options.shard) args.push("--shard", options.shard);
      if (options.headed) args.push("--headed");

      const pwNodeModules = pwCli ? path.resolve(path.dirname(pwCli), "../..") : undefined;
      const existingNodePath = process.env.NODE_PATH ? [process.env.NODE_PATH] : [];
      if (pwNodeModules) existingNodePath.unshift(pwNodeModules);

      const runEnv: Record<string, string> = {
        ...Object.fromEntries(Object.entries(process.env).filter((kv): kv is [string, string] => kv[1] !== undefined)),
        ...(options.env || {}),
        ...(existingNodePath.length > 0 ? { NODE_PATH: existingNodePath.join(path.delimiter) } : {}),
        PLAYWRIGHT_JSON_OUTPUT_NAME: jsonReportPath,
      };

      const spawnCwd = ephemeralConfigPath && pwNodeModules ? path.dirname(pwNodeModules) : cwd;
      logger.debug("RUNNER:SPAWN", `${cmd} ${args.join(" ")}`);
      const proc = await this.spawnSafe(cmd, args, {
        cwd: spawnCwd,
        timeoutMs,
        env: runEnv,
        onStdout: options.onStdout,
        onStderr: options.onStderr,
      });

      const durationMs = Date.now() - startTime;
      const combinedOutput = [proc.stdout, proc.stderr].filter(Boolean).join("\n");

      // Parse Playwright native JSON report whenever produced
      const jsonReport = await this.readJsonReport(jsonReportPath);
      if (jsonReport) {
        return this.buildResultFromJson(jsonReport, proc.code, proc.timedOut, durationMs, combinedOutput, proc.stderr);
      }

      // Fallback ONLY when Playwright exited before writing JSON (no tests / config error / timeout)
      const exitReason = proc.timedOut
        ? "RUNNER_TIMEOUT"
        : /No tests found/i.test(combinedOutput)
          ? "NO_TESTS"
          : /Cannot find module|SyntaxError|Config/i.test(combinedOutput)
            ? "CONFIG_ERROR"
            : proc.code === 0
              ? "OK"
              : "PROCESS_ERROR";

      return {
        passed: proc.code === 0 && !proc.timedOut && exitReason === "OK",
        totalTests: 0,
        passedTests: 0,
        failedTests: proc.code === 0 ? 0 : 1,
        skippedTests: 0,
        flakyTests: 0,
        timedOutTests: proc.timedOut ? 1 : 0,
        durationMs,
        exitCode: proc.code,
        exitReason,
        output: combinedOutput,
        stderr: proc.stderr,
        tests: [],
        failedDetails:
          proc.code === 0
            ? []
            : [
                {
                  title: exitReason,
                  error: combinedOutput.slice(0, 600),
                  diagnosis: this.analyzer.diagnose(combinedOutput),
                },
              ],
        repairAttempts: [],
      };
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async spawnSafe(
    cmd: string,
    args: string[],
    opts: {
      cwd: string;
      timeoutMs: number;
      env?: Record<string, string>;
      onStdout?: (s: string) => void;
      onStderr?: (s: string) => void;
    }
  ): Promise<{ code: number; stdout: string; stderr: string; timedOut: boolean }> {
    const MAX_BUF = 4 * 1024 * 1024;
    return new Promise((resolve) => {
      const child = spawn(cmd, args, {
        cwd: opts.cwd,
        env: opts.env || process.env,
        shell: false,
        detached: process.platform !== "win32",
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        killProcessGroup(child);
      }, opts.timeoutMs);

      child.stdout?.on("data", (chunk: Buffer) => {
        const str = chunk.toString("utf-8");
        opts.onStdout?.(str);
        if (stdout.length < MAX_BUF) stdout += str;
      });

      child.stderr?.on("data", (chunk: Buffer) => {
        const str = chunk.toString("utf-8");
        opts.onStderr?.(str);
        if (stderr.length < MAX_BUF) stderr += str;
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({ code: 1, stdout, stderr: `${stderr}\n${err.message}`, timedOut });
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? (timedOut ? 124 : 1), stdout, stderr, timedOut });
      });
    });
  }

  private async readJsonReport(jsonPath: string): Promise<PlaywrightJsonReport | null> {
    try {
      const raw = await fs.readFile(jsonPath, "utf-8");
      return JSON.parse(raw) as PlaywrightJsonReport;
    } catch {
      return null;
    }
  }

  private buildResultFromJson(
    report: PlaywrightJsonReport,
    exitCode: number,
    timedOut: boolean,
    durationMs: number,
    output: string,
    stderr: string
  ): ExecutionResult {
    const records: TestExecutionRecord[] = [];

    const walk = (suite: PlaywrightJsonSuite, parentTitles: string[]) => {
      const nextTitles = suite.title ? [...parentTitles, suite.title] : parentTitles;
      for (const spec of suite.specs || []) {
        for (const t of spec.tests || []) {
          const attempts = t.results || [];
          const last = attempts[attempts.length - 1];
          const firstFailed = attempts.find((a) => a.status === "failed" || a.status === "timedOut");
          const passedOnRetry = attempts.length > 1 && last?.status === "passed" && Boolean(firstFailed);

          let status: TestExecutionRecord["status"] = "passed";
          if (passedOnRetry || t.status === "flaky") status = "flaky";
          else if (last?.status === "timedOut") status = "timedOut";
          else if (last?.status === "skipped") status = "skipped";
          else if (last?.status === "interrupted") status = "interrupted";
          else if (last?.status === "failed" || t.status === "unexpected") status = "failed";

          const errObj = last?.error || last?.errors?.[0] || firstFailed?.error || firstFailed?.errors?.[0];
          const errMsg = errObj?.message || "";
          const errStack = errObj?.stack || "";

          const attachments = last?.attachments || [];
          const findAtt = (nameRe: RegExp) => attachments.find((a) => a.name && nameRe.test(a.name))?.path;

          const diagnosis =
            status === "failed" || status === "timedOut" || status === "flaky"
              ? this.analyzer.diagnose({
                  errorMessage: errMsg || output,
                  errorStack: errStack,
                  stderr,
                  retries: Math.max(0, attempts.length - 1),
                  passedOnRetry,
                })
              : undefined;

          const fullTitle = [...nextTitles, spec.title].filter(Boolean).join(" > ");
          const id = crypto
            .createHash("sha256")
            .update(`${spec.file || ""}:${spec.line || 0}:${t.projectName || ""}:${fullTitle}`)
            .digest("hex")
            .slice(0, 12);

          records.push({
            id,
            title: fullTitle,
            file: spec.file,
            line: spec.line,
            column: spec.column,
            project: t.projectName,
            status,
            durationMs: attempts.reduce((acc, a) => acc + (a.duration || 0), 0),
            retries: Math.max(0, attempts.length - 1),
            error: errMsg || undefined,
            errorStack: errStack || undefined,
            diagnosis,
            artifacts: {
              trace: findAtt(/trace/i),
              screenshot: findAtt(/screenshot/i),
              video: findAtt(/video/i),
              errorContext: findAtt(/error-context/i),
            },
          });
        }
      }
      for (const child of suite.suites || []) {
        walk(child, nextTitles);
      }
    };

    for (const s of report.suites || []) {
      walk(s, []);
    }

    const passedTests = records.filter((r) => r.status === "passed").length;
    const flakyTests = records.filter((r) => r.status === "flaky").length;
    const failedTests = records.filter((r) => r.status === "failed" || r.status === "interrupted").length;
    const timedOutTests = records.filter((r) => r.status === "timedOut").length;
    const skippedTests = records.filter((r) => r.status === "skipped").length;
    const totalTests = records.length;

    const failedDetails = records
      .filter((r) => r.status === "failed" || r.status === "timedOut")
      .map((r) => ({
        title: r.title,
        error: r.error || "Test failed",
        file: r.file,
        line: r.line,
        diagnosis: r.diagnosis,
      }));

    const passed = !timedOut && exitCode === 0 && failedTests === 0 && timedOutTests === 0 && totalTests > 0;

    return {
      passed,
      totalTests,
      passedTests: passedTests + flakyTests,
      failedTests: failedTests + timedOutTests,
      skippedTests,
      flakyTests,
      timedOutTests,
      durationMs: report.stats?.duration ?? durationMs,
      exitCode,
      exitReason: timedOut
        ? "RUNNER_TIMEOUT"
        : totalTests === 0
          ? "NO_TESTS"
          : passed
            ? "OK"
            : "TEST_FAILURE",
      output,
      stderr,
      tests: records,
      failedDetails,
      repairAttempts: [],
    };
  }

  private async detectBddSetup(cwd: string): Promise<boolean> {
    try {
      const pwConfig = await fs.readFile(path.join(cwd, "playwright.config.ts"), "utf-8");
      if (!pwConfig.includes("defineBddConfig")) return false;
      const entries = await fs.readdir(path.join(cwd, "features"));
      return entries.some((f) => f.endsWith(".feature"));
    } catch {
      return false;
    }
  }
}
