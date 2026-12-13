import type { FailureDiagnosis } from "../../core/schemas/index.js";

export interface FailureSignals {
  errorMessage: string;
  errorStack?: string;
  stderr?: string;
  retries?: number;
  passedOnRetry?: boolean;
  httpStatus?: number;
}

/**
 * 8-Category Precedence Failure Taxonomy with strict `safeToAutoRepair` gate.
 *
 * Precedence (highest to lowest):
 * 1. TEST_CODE_BUG          -> safeToAutoRepair: false
 * 2. ENV_INFRA_ERROR        -> safeToAutoRepair: false
 * 3. NETWORK_API_ERROR      -> safeToAutoRepair: false
 * 4. FLAKY_TRANSIENT        -> safeToAutoRepair: false
 * 5. LOCATOR_AMBIGUOUS      -> safeToAutoRepair: true
 * 6. ACTIONABILITY_ERROR    -> safeToAutoRepair: false
 * 7. APP_DEFECT_OR_ASSERTION-> safeToAutoRepair: false (NEVER auto-edit assertions!)
 * 8. LOCATOR_DRIFT          -> safeToAutoRepair: true
 */
export class FailureAnalyzer {
  diagnose(input: string | FailureSignals): FailureDiagnosis {
    const signals: FailureSignals =
      typeof input === "string" ? { errorMessage: input } : input;
    const combined = [signals.errorMessage, signals.errorStack || "", signals.stderr || ""]
      .join("\n")
      .trim();

    // 1. TEST_CODE_BUG
    if (
      /\b(SyntaxError|TypeError|ReferenceError|TS\d{4}:|Cannot find module|MODULE_NOT_FOUND|Missing step definition|Multiple definitions matched|\[SENTINEL:UNRESOLVED\])\b/i.test(
        combined
      )
    ) {
      return {
        category: "TEST_CODE_BUG",
        confidence: 0.96,
        rootCause: "Test compilation, runtime JavaScript error, or unresolved step definition",
        evidence: this.extractEvidenceLines(combined, /SyntaxError|TypeError|ReferenceError|TS\d{4}|Cannot find module|Missing step|UNRESOLVED/i),
        suggestedAction: "Fix test code or unresolved step definition manually; do not auto-patch selectors.",
        safeToAutoRepair: false,
      };
    }

    // 2. ENV_INFRA_ERROR
    if (
      /\b(Executable doesn't exist|ECONNREFUSED|ENOTFOUND|ERR_NAME_NOT_RESOLVED|Target page, context or browser has been closed|browserType\.launch|No tests found)\b/i.test(
        combined
      )
    ) {
      return {
        category: "ENV_INFRA_ERROR",
        confidence: 0.95,
        rootCause: "Environment, browser binary, DNS, or target server unavailability",
        evidence: this.extractEvidenceLines(combined, /Executable|ECONNREFUSED|ENOTFOUND|ERR_NAME_NOT_RESOLVED|closed|No tests found/i),
        suggestedAction: "Run `karsa-sentinel doctor` and verify target server/browser installation.",
        safeToAutoRepair: false,
      };
    }

    // 3. NETWORK_API_ERROR
    if (
      (signals.httpStatus && signals.httpStatus >= 500) ||
      /\b(net::ERR_|500 Internal Server Error|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|HTTP\s+5\d{2}|ECONNRESET|ETIMEDOUT)\b/i.test(
        combined
      )
    ) {
      return {
        category: "NETWORK_API_ERROR",
        confidence: 0.93,
        rootCause: "Backend HTTP 5xx or network transport failure",
        evidence: this.extractEvidenceLines(combined, /net::ERR_|500|502|503|504|ECONNRESET|ETIMEDOUT/i),
        suggestedAction: "Investigate backend/network outage; self-repair is blocked to avoid masking incidents.",
        safeToAutoRepair: false,
      };
    }

    // 4. FLAKY_TRANSIENT
    if (signals.passedOnRetry || (signals.retries && signals.retries > 0 && /flaky/i.test(combined))) {
      return {
        category: "FLAKY_TRANSIENT",
        confidence: 0.92,
        rootCause: "Test failed initially but passed on retry",
        evidence: [`Retries observed: ${signals.retries ?? 1}`],
        suggestedAction: "Stabilize async waits or backend test fixtures instead of patching locators.",
        safeToAutoRepair: false,
      };
    }

    // 5. LOCATOR_AMBIGUOUS (strict mode violation -> safe to narrow!)
    if (/strict mode violation|resolved to \d+ elements/i.test(combined)) {
      return {
        category: "LOCATOR_AMBIGUOUS",
        confidence: 0.94,
        rootCause: "Locator matched multiple elements in Playwright strict mode",
        evidence: this.extractEvidenceLines(combined, /strict mode violation|resolved to \d+ elements|locator\(/i),
        suggestedAction: "Narrow locator using accessible name, test-id, or container scoping.",
        safeToAutoRepair: true,
      };
    }

    // 6. ACTIONABILITY_ERROR (element found, but obscured/disabled/detached)
    if (
      /intercepts pointer events|element is not enabled|element is disabled|element is outside of the viewport|not attached to the DOM|element is not stable/i.test(
        combined
      )
    ) {
      return {
        category: "ACTIONABILITY_ERROR",
        confidence: 0.91,
        rootCause: "Target element exists but is obscured by overlay, disabled, or detached",
        evidence: this.extractEvidenceLines(combined, /intercepts pointer|not enabled|disabled|viewport|attached/i),
        suggestedAction: "Dismiss obstructing overlay or wait for interactive state; locator itself is not drifted.",
        safeToAutoRepair: false,
      };
    }

    // 7. APP_DEFECT_OR_ASSERTION (expect(...) value/text/URL mismatch -> NEVER auto-repair!)
    const isExpectFailure =
      /expect\(.*\)\.(?:toHaveText|toContainText|toHaveValue|toHaveURL|toBe|toEqual|toHaveCount|toBeHidden|not\.)/i.test(
        combined
      ) ||
      (/Expected\s+(?:string|pattern|substring|value):/i.test(combined) &&
        /Received\s+(?:string|value):/i.test(combined));

    if (isExpectFailure) {
      return {
        category: "APP_DEFECT_OR_ASSERTION",
        confidence: 0.94,
        rootCause: "Application output or URL did not match expected assertion value",
        evidence: this.extractEvidenceLines(combined, /expect\(|Expected|Received/i),
        suggestedAction: "Inspect potential application bug or update requirement specification; self-repair is strictly blocked.",
        safeToAutoRepair: false,
      };
    }

    // 8. LOCATOR_DRIFT (waiting for locator / getBy* timed out on healthy page -> safe to repair!)
    if (
      /waiting for (?:locator|getBy[A-Z]\w*)\(|Timeout \d+ms exceeded[\s\S]*?(?:locator|getBy[A-Z]\w*)\(|toBeVisible[\s\S]*?element\(s\) not found/i.test(
        combined
      )
    ) {
      return {
        category: "LOCATOR_DRIFT",
        confidence: 0.89,
        rootCause: "Element locator timed out / not found on page (UI selector likely changed)",
        evidence: this.extractEvidenceLines(combined, /waiting for|Timeout|locator\(|getBy\w+\(|not found/i),
        suggestedAction: "Propose and live-validate a replacement locator from current ARIA/DOM snapshot.",
        safeToAutoRepair: true,
      };
    }

    return {
      category: "UNKNOWN",
      confidence: 0.3,
      rootCause: "Unclassified failure — inspect full trace and error stack",
      evidence: this.extractEvidenceLines(combined, /Error:/i),
      suggestedAction: "Review Playwright trace and logs manually.",
      safeToAutoRepair: false,
    };
  }

  private extractEvidenceLines(text: string, pattern: RegExp): string[] {
    return text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && pattern.test(l))
      .slice(0, 4);
  }
}
