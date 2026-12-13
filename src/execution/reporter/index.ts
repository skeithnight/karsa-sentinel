import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import {
  SentinelReportSchema,
  type ExecutionResult,
  type SentinelReport,
  type TelemetrySummary,
} from "../../core/schemas/index.js";
import { getPackageVersion } from "../../cli/version.js";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface ReportOutputPaths {
  jsonPath?: string;
  junitPath?: string;
  htmlPath?: string;
}

/**
 * Multi-Format TestReporter:
 * 1. Crash-free ANSI terminal summary (safe width math using `stripVTControlCharacters` & `Math.max(0, ...)`)
 * 2. Canonical Zod-validated `sentinel-report.json` (schema v1.0.0)
 * 3. CI-native `sentinel-junit.xml` (encodes Failure Taxonomy category in `<failure type="...">`)
 * 4. Standalone Zero-CDN Evidence HTML Dashboard (`sentinel-report.html`)
 */
export class TestReporter {
  buildCanonicalReport(
    result: ExecutionResult,
    options: { baseUrl?: string; telemetry?: TelemetrySummary } = {}
  ): SentinelReport {
    const now = new Date().toISOString();
    const taxonomyCounts: Record<string, number> = {};
    for (const t of result.tests) {
      if (t.diagnosis) {
        taxonomyCounts[t.diagnosis.category] = (taxonomyCounts[t.diagnosis.category] || 0) + 1;
      }
    }
    const repairedCount = result.repairAttempts.filter((a) => a.outcome === "healed").length;

    return SentinelReportSchema.parse({
      schemaVersion: "1.0.0",
      runId: `run-${crypto.randomBytes(4).toString("hex")}`,
      startedAt: new Date(Date.now() - Math.max(0, result.durationMs)).toISOString(),
      finishedAt: now,
      environment: {
        nodeVersion: process.version,
        platform: process.platform,
        baseUrl: options.baseUrl,
        sentinelVersion: getPackageVersion(),
      },
      summary: {
        passed: result.passed,
        total: result.totalTests,
        passedCount: result.passedTests,
        failedCount: result.failedTests,
        skippedCount: result.skippedTests,
        flakyCount: result.flakyTests,
        repairedCount,
        durationMs: result.durationMs,
      },
      taxonomyCounts,
      tests: result.tests,
      repairAttempts: result.repairAttempts,
      telemetry: options.telemetry,
    });
  }

  formatSummary(result: ExecutionResult, reportPaths?: ReportOutputPaths): string {
    const width = 54;
    const borderTop = `┌${"─".repeat(width)}┐`;
    const borderMid = `├${"─".repeat(width)}┤`;
    const borderBot = `└${"─".repeat(width)}┘`;

    const padRow = (content: string) => {
      const visibleLen = stripVTControlCharacters(content).length;
      const pad = Math.max(0, width - visibleLen - 2);
      return `│ ${content}${" ".repeat(pad)} │`;
    };

    const statusBadge = result.passed
      ? "\x1b[32mPASSED\x1b[0m"
      : "\x1b[31mFAILED\x1b[0m";

    const durationSec = (Math.max(0, result.durationMs) / 1000).toFixed(2);
    const repaired = result.repairAttempts.filter((r) => r.outcome === "healed").length;
    const suggested = result.repairAttempts.filter((r) => r.outcome === "suggested").length;

    const rows: string[] = [
      "",
      borderTop,
      padRow(`\x1b[1mKarsa Sentinel — Execution Summary\x1b[0m`),
      borderMid,
      padRow(`Status   : ${statusBadge}  (${result.exitReason})`),
      padRow(
        `Results  : \x1b[32m${result.passedTests} passed\x1b[0m | \x1b[31m${result.failedTests} failed\x1b[0m | \x1b[33m${result.flakyTests} flaky\x1b[0m | ${result.skippedTests} skipped`
      ),
      padRow(`Duration : ${durationSec}s (total ${result.totalTests} tests)`),
    ];

    if (repaired > 0 || suggested > 0) {
      rows.push(padRow(`Healing  : ${repaired} healed | ${suggested} diff suggestion(s)`));
    }

    // Group failures by taxonomy category
    const byCategory = new Map<string, number>();
    for (const t of result.tests) {
      if (t.diagnosis) {
        byCategory.set(t.diagnosis.category, (byCategory.get(t.diagnosis.category) || 0) + 1);
      }
    }
    if (byCategory.size > 0) {
      rows.push(borderMid);
      for (const [cat, count] of byCategory.entries()) {
        rows.push(padRow(`Failure  : ${cat} (${count})`));
      }
    }

    if (reportPaths && (reportPaths.htmlPath || reportPaths.jsonPath || reportPaths.junitPath)) {
      rows.push(borderMid);
      if (reportPaths.htmlPath) rows.push(padRow(`HTML     : ${path.basename(reportPaths.htmlPath)}`));
      if (reportPaths.jsonPath) rows.push(padRow(`JSON     : ${path.basename(reportPaths.jsonPath)}`));
      if (reportPaths.junitPath) rows.push(padRow(`JUnit    : ${path.basename(reportPaths.junitPath)}`));
    }

    rows.push(borderBot, "");
    return rows.join("\n");
  }

  formatJUnitXml(report: SentinelReport): string {
    const durationSec = (report.summary.durationMs / 1000).toFixed(3);
    const lines: string[] = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<testsuites name="Karsa Sentinel" tests="${report.summary.total}" failures="${report.summary.failedCount}" skipped="${report.summary.skippedCount}" time="${durationSec}">`,
      `  <testsuite name="sentinel" tests="${report.summary.total}" failures="${report.summary.failedCount}" skipped="${report.summary.skippedCount}" time="${durationSec}">`,
    ];

    for (const t of report.tests) {
      const timeSec = (t.durationMs / 1000).toFixed(3);
      const className = escapeXml(t.file || t.project || "sentinel");
      const name = escapeXml(t.title);

      if (t.status === "skipped") {
        lines.push(`    <testcase classname="${className}" name="${name}" time="${timeSec}"><skipped/></testcase>`);
      } else if (t.status === "failed" || t.status === "timedOut") {
        const type = escapeXml(t.diagnosis?.category || "FAILURE");
        const msg = escapeXml((t.error || "Test failed").slice(0, 500));
        const body = escapeXml(t.errorStack || t.error || "");
        lines.push(
          `    <testcase classname="${className}" name="${name}" time="${timeSec}">` +
            `<failure type="${type}" message="${msg}">${body}</failure>` +
            `</testcase>`
        );
      } else {
        lines.push(`    <testcase classname="${className}" name="${name}" time="${timeSec}"/>`);
      }
    }

    lines.push(`  </testsuite>`, `</testsuites>`, ``);
    return lines.join("\n");
  }

  formatHtmlDashboard(report: SentinelReport): string {
    const s = report.summary;
    const statusColor = s.passed ? "#16a34a" : "#dc2626";
    const statusText = s.passed ? "PASSED" : "FAILED";

    const testRows = report.tests
      .map((t) => {
        const badgeColor =
          t.status === "passed"
            ? "#16a34a"
            : t.status === "flaky"
              ? "#d97706"
              : t.status === "skipped"
                ? "#64748b"
                : "#dc2626";
        const cat = t.diagnosis ? `<span class="pill">${escapeHtml(t.diagnosis.category)}</span>` : "—";
        const errBlock = t.error
          ? `<details><summary>Error Details</summary><pre>${escapeHtml(t.error)}</pre></details>`
          : "";
        const traceLink = t.artifacts.trace
          ? `<div class="meta">Trace: <code>npx playwright show-trace ${escapeHtml(t.artifacts.trace)}</code></div>`
          : "";
        return `<tr>
          <td><span class="badge" style="background:${badgeColor}">${escapeHtml(t.status.toUpperCase())}</span></td>
          <td><strong>${escapeHtml(t.title)}</strong><div class="meta">${escapeHtml(t.file || "")}${t.line ? `:${t.line}` : ""}</div>${errBlock}${traceLink}</td>
          <td>${cat}</td>
          <td>${(t.durationMs / 1000).toFixed(2)}s</td>
        </tr>`;
      })
      .join("\n");

    const repairSection =
      report.repairAttempts.length > 0
        ? `<section class="card"><h2>Self-Healing Audit (${report.repairAttempts.length})</h2>${report.repairAttempts
            .map(
              (r) => `<div class="repair">
                <div><strong>${escapeHtml(r.outcome.toUpperCase())}</strong> — ${escapeHtml(r.file)} <span class="pill">${escapeHtml(r.diagnosisCategory)}</span></div>
                <div class="meta"><code>${escapeHtml(r.beforeSelector)}</code> → <code>${escapeHtml(r.afterSelector)}</code> (${escapeHtml(r.validationStatus)})</div>
                ${r.diff ? `<pre>${escapeHtml(r.diff)}</pre>` : ""}
              </div>`
            )
            .join("")}</section>`
        : "";

    const telemetrySection = report.telemetry
      ? `<section class="card"><h2>AI Compile / Heal Telemetry</h2><p>Calls: <strong>${report.telemetry.calls}</strong> | Prompt tokens: <strong>${report.telemetry.promptTokens}</strong> | Completion tokens: <strong>${report.telemetry.completionTokens}</strong> | Est. Cost: <strong>$${report.telemetry.estimatedCostUsd.toFixed(4)}</strong></p></section>`
      : "";

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Karsa Sentinel Report — ${escapeHtml(report.runId)}</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;line-height:1.5}
    .wrap{max-width:1100px;margin:0 auto}
    header{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:16px;margin-bottom:20px}
    h1{margin:0;font-size:22px} .blue{color:#1d4ed8}
    .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:20px}
    .kpi{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:14px}
    .kpi .num{font-size:24px;font-weight:700}
    .card{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:16px;margin-bottom:16px}
    table{width:100%;border-collapse:collapse}
    th,td{text-align:left;padding:10px;border-bottom:1px solid #e2e8f0;vertical-align:top}
    .badge{color:#fff;padding:3px 8px;border-radius:6px;font-size:11px;font-weight:700}
    .pill{background:#eff6ff;color:#1d4ed8;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
    .meta{font-size:12px;color:#64748b;margin-top:4px}
    pre{background:#0f172a;color:#e2e8f0;padding:10px;border-radius:8px;overflow:auto;font-size:12px}
    .repair{border-left:3px solid #1d4ed8;padding-left:12px;margin-bottom:12px}
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>KARSA <span class="blue">SENTINEL</span> — Verification Report</h1>
        <div class="meta">Run ID: ${escapeHtml(report.runId)} • Sentinel v${escapeHtml(report.environment.sentinelVersion)} • Node ${escapeHtml(report.environment.nodeVersion)} • ${escapeHtml(report.finishedAt)}</div>
      </div>
      <span class="badge" style="background:${statusColor};font-size:14px;padding:6px 14px">${statusText}</span>
    </header>
    <div class="kpis">
      <div class="kpi"><div class="meta">Total Tests</div><div class="num">${s.total}</div></div>
      <div class="kpi"><div class="meta">Passed</div><div class="num" style="color:#16a34a">${s.passedCount}</div></div>
      <div class="kpi"><div class="meta">Failed</div><div class="num" style="color:#dc2626">${s.failedCount}</div></div>
      <div class="kpi"><div class="meta">Flaky</div><div class="num" style="color:#d97706">${s.flakyCount}</div></div>
      <div class="kpi"><div class="meta">Healed</div><div class="num" style="color:#1d4ed8">${s.repairedCount}</div></div>
      <div class="kpi"><div class="meta">Duration</div><div class="num">${(s.durationMs / 1000).toFixed(2)}s</div></div>
    </div>
    ${repairSection}
    ${telemetrySection}
    <section class="card">
      <h2>Test Execution Breakdown</h2>
      <table>
        <thead><tr><th>Status</th><th>Scenario</th><th>Failure Taxonomy</th><th>Duration</th></tr></thead>
        <tbody>${testRows || '<tr><td colspan="4">No tests executed.</td></tr>'}</tbody>
      </table>
    </section>
  </div>
</body>
</html>
`;
  }

  async writeReports(
    report: SentinelReport,
    outputDir: string,
    formats: Array<"json" | "junit" | "html"> = ["json", "junit", "html"]
  ): Promise<ReportOutputPaths> {
    await fs.mkdir(outputDir, { recursive: true });
    const paths: ReportOutputPaths = {};

    if (formats.includes("json")) {
      paths.jsonPath = path.join(outputDir, "sentinel-report.json");
      await fs.writeFile(paths.jsonPath, JSON.stringify(report, null, 2), "utf-8");
    }
    if (formats.includes("junit")) {
      paths.junitPath = path.join(outputDir, "sentinel-junit.xml");
      await fs.writeFile(paths.junitPath, this.formatJUnitXml(report), "utf-8");
    }
    if (formats.includes("html")) {
      paths.htmlPath = path.join(outputDir, "sentinel-report.html");
      await fs.writeFile(paths.htmlPath, this.formatHtmlDashboard(report), "utf-8");
    }

    return paths;
  }
}
