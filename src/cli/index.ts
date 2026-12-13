#!/usr/bin/env node
import "dotenv/config";
import path from "node:path";
import { Command } from "commander";
import { createSentinel } from "../agents/orchestrator/index.js";
import { ExecutionAgent, type RepairMode } from "../agents/execution/index.js";
import { getAIProvider } from "../providers/router/index.js";
import { FileMemoryStore } from "../memory/store/index.js";
import { EXIT_CODES, SentinelError } from "../core/errors/index.js";
import { logger } from "../core/logger/index.js";
import { getPackageVersion } from "./version.js";
import { runInitCommand } from "./commands/init.js";
import { runDoctorCommand } from "./commands/doctor.js";
import { runAuthSaveCommand } from "./commands/auth.js";
import { runDemoCommand } from "./commands/demo.js";

function parseHeaders(rawList: string[] = []): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const item of rawList) {
    const idx = item.indexOf(":");
    if (idx > 0) {
      headers[item.slice(0, idx).trim()] = item.slice(idx + 1).trim();
    }
  }
  return headers;
}

function handleCliError(err: unknown, jsonMode: boolean): never {
  const sentinelErr = err instanceof SentinelError ? err : null;
  const code = sentinelErr?.exitCode ?? EXIT_CODES.TEST_OR_RESOLUTION_FAILURE;
  const message = err instanceof Error ? err.message : String(err);

  if (jsonMode) {
    process.stdout.write(
      JSON.stringify({ ok: false, error: message, code: sentinelErr?.code || "UNKNOWN_ERROR", exitCode: code }, null, 2) + "\n"
    );
  } else {
    logger.error(message, err);
  }
  process.exit(code);
}

const program = new Command();

program
  .name("karsa-sentinel")
  .description("Evidence-first AI QA compiler: Product Specs & Manual Cases → Verified Playwright BDD Suites")
  .version(getPackageVersion())
  .option("-d, --debug", "Enable verbose debug logging (secrets automatically redacted)")
  .option("--ci", "Non-interactive CI mode (deterministic output & strict exit codes)")
  .option("--json", "Emit machine-readable JSON to stdout (routes logs to stderr)")
  .option("--config <path>", "Path to sentinel.config.json or sentinel.config.ts")
  .option("--env <profile>", "Named environment profile from sentinel config")
  .hook("preAction", (thisCommand) => {
    const opts = thisCommand.opts();
    logger.configure({
      debug: Boolean(opts.debug) || process.env.DEBUG === "true" || process.env.SENTINEL_DEBUG === "true",
      useStderr: Boolean(opts.json),
    });
  });

// ── init ────────────────────────────────────────────────────────────────
program
  .command("init")
  .description("Safely initialize Karsa Sentinel (auto-detects Greenfield vs Existing Playwright Repo)")
  .option("--url <url>", "Default target application URL", "http://localhost:3000")
  .option("--test-id-attr <attr>", "Custom test ID attribute", "data-test")
  .option("-y, --yes", "Non-interactive defaults")
  .option("--force", "Overwrite existing configuration files")
  .option("--dry-run", "Preview files that would be created/updated without writing")
  .action(async (cmdOpts) => {
    const globalOpts = program.opts();
    try {
      const res = await runInitCommand({
        url: cmdOpts.url,
        testIdAttr: cmdOpts.testIdAttr,
        yes: Boolean(cmdOpts.yes || globalOpts.ci),
        force: Boolean(cmdOpts.force),
        dryRun: Boolean(cmdOpts.dryRun),
      });
      if (globalOpts.json) {
        process.stdout.write(JSON.stringify({ ok: true, ...res }, null, 2) + "\n");
      }
    } catch (err) {
      handleCliError(err, Boolean(globalOpts.json));
    }
  });

// ── doctor ──────────────────────────────────────────────────────────────
program
  .command("doctor")
  .description("Run preflight diagnostics (Node, Playwright Chromium, playwright-bdd, config, AI provider, BASE_URL)")
  .option("-u, --url <url>", "Target URL to check reachability")
  .action(async (cmdOpts) => {
    const globalOpts = program.opts();
    try {
      const report = await runDoctorCommand({
        configPath: globalOpts.config,
        url: cmdOpts.url,
      });

      if (globalOpts.json) {
        process.stdout.write(JSON.stringify(report, null, 2) + "\n");
      } else {
        logger.info("\n🩺 Karsa Sentinel Doctor\n");
        for (const c of report.checks) {
          const icon = c.status === "pass" ? "✅" : c.status === "warn" ? "⚠️ " : "❌";
          logger.info(`  ${icon} ${c.name.padEnd(22)} ${c.detail}`);
          if (c.fix) logger.info(`     ↳ Fix: ${c.fix}`);
        }
        logger.info("");
      }

      if (!report.ok) process.exit(EXIT_CODES.CONFIG_OR_USAGE_ERROR);
    } catch (err) {
      handleCliError(err, Boolean(globalOpts.json));
    }
  });

// ── auth save ───────────────────────────────────────────────────────────
const authCmd = program.command("auth").description("Manage authenticated Playwright storageState sessions");

authCmd
  .command("save <loginUrl>")
  .description("Launch browser to log in once and save Playwright storageState JSON")
  .option("-o, --out <path>", "Output storageState JSON path", ".sentinel/auth.json")
  .option("--headless", "Run headlessly (for non-interactive cookie capture)")
  .action(async (loginUrl: string, cmdOpts) => {
    const globalOpts = program.opts();
    try {
      const res = await runAuthSaveCommand(loginUrl, {
        out: cmdOpts.out,
        headless: Boolean(cmdOpts.headless || globalOpts.ci),
      });
      if (globalOpts.json) {
        process.stdout.write(JSON.stringify({ ok: true, ...res }, null, 2) + "\n");
      }
    } catch (err) {
      handleCliError(err, Boolean(globalOpts.json));
    }
  });

// ── demo ────────────────────────────────────────────────────────────────
program
  .command("demo")
  .description("Run a 60-second zero-config offline sandbox demonstrating live Execute-then-Compile + green Playwright run")
  .action(async () => {
    const globalOpts = program.opts();
    try {
      const res = await runDemoCommand();
      if (globalOpts.json) {
        process.stdout.write(JSON.stringify({ ok: res.passed, ...res }, null, 2) + "\n");
      }
      if (!res.passed) process.exit(EXIT_CODES.TEST_OR_RESOLUTION_FAILURE);
    } catch (err) {
      handleCliError(err, Boolean(globalOpts.json));
    }
  });

// ── generate ────────────────────────────────────────────────────────────
program
  .command("generate <docPath>")
  .description("Compile Markdown (.md), Gherkin (.feature), or CSV (.csv) specs into live-verified Playwright BDD suites")
  .option("-u, --url <url>", "Target application URL")
  .option("-o, --output <dir>", "Output directory for standalone mode")
  .option("-m, --mode <mode>", "Generation mode: enterprise | standalone")
  .option("--explore <mode>", "Exploration mode: live (execute-then-compile) | static")
  .option("-p, --provider <name>", "AI provider: openai | gemini | anthropic | ollama | openai-compatible | 9router | mock")
  .option("--model <name>", "Override AI model name")
  .option("--storage-state <path>", "Path to Playwright storageState JSON for authenticated exploration")
  .option("--header <key:value>", "Extra HTTP header (repeatable)", (v, prev: string[]) => [...prev, v], [] as string[])
  .option("--skip-crawl", "Skip live browser exploration")
  .option("--force", "Bypass incremental memory cache and force full regeneration")
  .option("--no-cache", "Alias for --force")
  .option("--dry-run", "Preview resolved steps and planned file writes without touching disk")
  .option("--plan", "Alias for --dry-run")
  .option("--policy <policy>", "Unresolved step policy: strict | warn")
  .action(async (docPath: string, cmdOpts) => {
    const globalOpts = program.opts();
    try {
      const { config, orchestrator } = await createSentinel({
        configPath: globalOpts.config,
        envProfile: globalOpts.env,
        provider:
          cmdOpts.provider || cmdOpts.model
            ? getAIProvider({ provider: cmdOpts.provider, model: cmdOpts.model })
            : undefined,
      });

      const resolvedDoc = path.resolve(docPath);
      const dryRun = Boolean(cmdOpts.dryRun || cmdOpts.plan);
      const force = Boolean(cmdOpts.force || cmdOpts.cache === false);

      const result = await orchestrator.run(resolvedDoc, {
        targetUrl: cmdOpts.url,
        outputDir: cmdOpts.output,
        mode: cmdOpts.mode,
        exploreMode: cmdOpts.explore,
        skipCrawl: Boolean(cmdOpts.skipCrawl),
        force,
        dryRun,
        storageState: cmdOpts.storageState,
        extraHTTPHeaders: parseHeaders(cmdOpts.header),
        policy: cmdOpts.policy,
        config,
      });

      const metrics = result.traceIR?.metrics;
      if (globalOpts.json) {
        process.stdout.write(
          JSON.stringify(
            {
              ok: true,
              skipped: Boolean(result.skipped),
              dryRun,
              requirement: { id: result.requirement.id, title: result.requirement.title },
              metrics,
              artifacts: result.artifacts,
              telemetry: result.telemetry,
            },
            null,
            2
          ) + "\n"
        );
      } else {
        if (result.skipped) {
          logger.info(`\n⚡ Unchanged requirement — reused verified artifacts from cache (${result.artifacts.featureFile})`);
        } else {
          logger.info(`\n✅ Generation complete${dryRun ? " [DRY-RUN]" : ""}: ${result.requirement.title}`);
          if (metrics) {
            logger.info(
              `   Resolution : ${metrics.resolvedSteps} resolved | ${metrics.ambiguousSteps} ambiguous | ${metrics.unresolvedSteps} unresolved | ${metrics.liveVerifiedSteps} live-verified`
            );
          }
          for (const f of result.artifacts.plannedFiles) {
            logger.info(`   [${f.action.toUpperCase()}] ${path.relative(process.cwd(), f.path)}`);
          }
          if (result.telemetry && result.telemetry.calls > 0) {
            logger.info(
              `   AI Usage   : ${result.telemetry.calls} call(s), ${result.telemetry.promptTokens + result.telemetry.completionTokens} tokens (~$${result.telemetry.estimatedCostUsd.toFixed(4)})`
            );
          }
        }
      }

      if ((cmdOpts.policy || config.resolution.policy) === "strict" && metrics && metrics.unresolvedSteps > 0) {
        process.exit(EXIT_CODES.TEST_OR_RESOLUTION_FAILURE);
      }
    } catch (err) {
      handleCliError(err, Boolean(globalOpts.json));
    }
  });

// ── run (alias: test) ───────────────────────────────────────────────────
program
  .command("run [testPath]")
  .alias("test")
  .description("Execute Playwright/BDD tests deterministically with structured reporting and opt-in safe self-healing")
  .option("--mode <mode>", "Execution mode: auto | bdd | standalone", "auto")
  .option("--repair [mode]", "Opt-in self-healing mode: off | suggest | apply (defaults to off)")
  .option("--no-repair", "Explicitly disable self-healing")
  .option("--max-attempts <n>", "Max self-healing attempts", "2")
  .option("-u, --url <url>", "Target application BASE_URL")
  .option("--storage-state <path>", "Playwright storageState JSON for repair validation")
  .option("--workers <n>", "Playwright parallel worker count")
  .option("--retries <n>", "Playwright test retry count")
  .option("--project <name>", "Playwright project name (repeatable)", (v, prev: string[]) => [...prev, v], [] as string[])
  .option("--grep <pattern>", "Filter tests by title regex")
  .option("--shard <x/y>", "Shard tests across CI runners")
  .option("--headed", "Run tests in headed browser mode")
  .option("--timeout <ms>", "Runner timeout in milliseconds")
  .option("--report <formats>", "Comma-separated report formats: json,junit,html", "json,junit,html")
  .option("--report-dir <dir>", "Output directory for Sentinel reports", "sentinel-reports")
  .action(async (testPath: string | undefined, cmdOpts) => {
    const globalOpts = program.opts();
    try {
      let repairMode: RepairMode = "off";
      if (cmdOpts.repair === true) repairMode = "apply";
      else if (typeof cmdOpts.repair === "string" && ["off", "suggest", "apply"].includes(cmdOpts.repair)) {
        repairMode = cmdOpts.repair as RepairMode;
      }

      const formats = String(cmdOpts.report || "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s): s is "json" | "junit" | "html" => s === "json" || s === "junit" || s === "html");

      const agent = new ExecutionAgent();
      const res = await agent.executeAndReport(testPath, {
        mode: cmdOpts.mode,
        repairMode,
        maxAttempts: Number.parseInt(cmdOpts.maxAttempts, 10) || 2,
        baseUrl: cmdOpts.url,
        storageState: cmdOpts.storageState,
        workers: cmdOpts.workers ? Number.parseInt(cmdOpts.workers, 10) : undefined,
        retries: cmdOpts.retries ? Number.parseInt(cmdOpts.retries, 10) : undefined,
        projects: cmdOpts.project?.length ? cmdOpts.project : undefined,
        grep: cmdOpts.grep,
        shard: cmdOpts.shard,
        headed: Boolean(cmdOpts.headed),
        timeoutMs: cmdOpts.timeout ? Number.parseInt(cmdOpts.timeout, 10) : undefined,
        reportFormats: formats,
        reportDir: cmdOpts.reportDir,
      });

      if (globalOpts.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      }

      if (!res.passed) {
        const repairAttempted = res.repairAttempts.some((a) => a.outcome === "rolled_back" || a.outcome === "suggested");
        process.exit(repairAttempted && repairMode === "apply" ? EXIT_CODES.REPAIR_FAILED : EXIT_CODES.TEST_OR_RESOLUTION_FAILURE);
      }
    } catch (err) {
      handleCliError(err, Boolean(globalOpts.json));
    }
  });

// ── cache clear ─────────────────────────────────────────────────────────
const cacheCmd = program.command("cache").description("Manage .sentinel/ local memory and cache");

cacheCmd
  .command("clear [namespace]")
  .description("Clear all .sentinel/ memory (or a specific namespace: requirements, application, automation, resolutions)")
  .action(async (namespace?: string) => {
    const globalOpts = program.opts();
    try {
      const store = new FileMemoryStore();
      await store.clear(namespace);
      if (globalOpts.json) {
        process.stdout.write(JSON.stringify({ ok: true, cleared: namespace || "all" }, null, 2) + "\n");
      } else {
        logger.info(`🧹 Cleared Sentinel cache (${namespace || "all namespaces"}).`);
      }
    } catch (err) {
      handleCliError(err, Boolean(globalOpts.json));
    }
  });

program.parseAsync(process.argv).catch((err) => handleCliError(err, process.argv.includes("--json")));
