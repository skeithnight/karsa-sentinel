import { describe, it, expect } from "vitest";
import {
  FailureAnalyzer,
  TestReporter,
  extractFailedSelector,
  type ExecutionResult,
} from "../../src/index.js";

describe("8-Category Failure Taxonomy, Selector Extraction & Multi-Format Reporting", () => {
  const analyzer = new FailureAnalyzer();

  it("accurately classifies all 8 failure categories and enforces safeToAutoRepair gate", () => {
    expect(analyzer.diagnose("SyntaxError: Unexpected token").category).toBe("TEST_CODE_BUG");
    expect(analyzer.diagnose("SyntaxError: Unexpected token").safeToAutoRepair).toBe(false);

    expect(analyzer.diagnose("Error: connect ECONNREFUSED 127.0.0.1:3000").category).toBe("ENV_INFRA_ERROR");
    expect(analyzer.diagnose("Error: connect ECONNREFUSED 127.0.0.1:3000").safeToAutoRepair).toBe(false);

    expect(analyzer.diagnose({ errorMessage: "Page failed", httpStatus: 500 }).category).toBe("NETWORK_API_ERROR");
    expect(analyzer.diagnose("500 Internal Server Error").safeToAutoRepair).toBe(false);

    expect(analyzer.diagnose({ errorMessage: "passed retry", retries: 1, passedOnRetry: true }).category).toBe("FLAKY_TRANSIENT");

    const amb = analyzer.diagnose('strict mode violation: locator(\'[data-test="action"]\') resolved to 2 elements');
    expect(amb.category).toBe("LOCATOR_AMBIGUOUS");
    expect(amb.safeToAutoRepair).toBe(true);

    const act = analyzer.diagnose("div[data-test=overlay] intercepts pointer events");
    expect(act.category).toBe("ACTIONABILITY_ERROR");
    expect(act.safeToAutoRepair).toBe(false);

    const appBug = analyzer.diagnose("expect(locator).toContainText('$29.99')\nExpected string: \"$29.99\"\nReceived string: \"$999.00\"");
    expect(appBug.category).toBe("APP_DEFECT_OR_ASSERTION");
    expect(appBug.safeToAutoRepair).toBe(false);

    const drift = analyzer.diagnose("Timeout 5000ms exceeded.\nCall log:\n  - waiting for locator('[data-test=\"submit-order\"]')");
    expect(drift.category).toBe("LOCATOR_DRIFT");
    expect(drift.safeToAutoRepair).toBe(true);
  });

  it("extracts selectors containing nested double/single quotes and getByTestId()", () => {
    expect(
      extractFailedSelector("waiting for locator('[data-test=\"submit-order\"]')")?.selector
    ).toBe('[data-test="submit-order"]');
    expect(
      extractFailedSelector('waiting for locator("[data-test=\'login\']")')?.selector
    ).toBe("[data-test='login']");
    expect(extractFailedSelector("waiting for getByTestId('checkout-btn')")?.selector).toContain("checkout-btn");
  });

  it("renders crash-free terminal summary, Zod JSON v1.0.0, JUnit XML & HTML Dashboard", () => {
    const reporter = new TestReporter();
    const res: ExecutionResult = {
      passed: false,
      totalTests: 2,
      passedTests: 1,
      failedTests: 1,
      skippedTests: 0,
      flakyTests: 0,
      timedOutTests: 0,
      durationMs: 123456789, // stress-tests box padding (no RangeError!)
      exitCode: 1,
      exitReason: "TEST_FAILURE",
      output: "",
      stderr: "",
      tests: [
        {
          id: "t1",
          title: "Login works",
          file: "login.spec.ts",
          line: 4,
          status: "passed",
          durationMs: 500,
          retries: 0,
          artifacts: {},
        },
        {
          id: "t2",
          title: "Checkout <script>alert(1)</script> & order",
          file: "checkout.spec.ts",
          line: 12,
          status: "failed",
          durationMs: 1500,
          retries: 0,
          error: 'Expected "$29.99" received "$999.00"',
          diagnosis: analyzer.diagnose('expect(x).toContainText("$29.99")'),
          artifacts: { trace: "trace.zip" },
        },
      ],
      failedDetails: [],
      repairAttempts: [],
    };

    const summary = reporter.formatSummary(res);
    expect(summary).toContain("Karsa Sentinel");
    expect(summary).toContain("APP_DEFECT_OR_ASSERTION");

    const canonical = reporter.buildCanonicalReport(res);
    expect(canonical.schemaVersion).toBe("1.0.0");

    const junit = reporter.formatJUnitXml(canonical);
    expect(junit).toContain('type="APP_DEFECT_OR_ASSERTION"');
    expect(junit).not.toContain("<script>");

    const html = reporter.formatHtmlDashboard(canonical);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
  });
});
