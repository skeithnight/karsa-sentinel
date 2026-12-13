export type SentinelErrorCode =
  | "CONFIG_ERROR"
  | "PARSE_ERROR"
  | "CRAWL_ERROR"
  | "PROVIDER_ERROR"
  | "RESOLUTION_ERROR"
  | "EXECUTION_ERROR"
  | "REPAIR_ERROR"
  | "SECURITY_ERROR";

/**
 * Standard CLI exit codes for deterministic CI/CD integration:
 * 0 - Success / All tests passed
 * 1 - Test execution failure or strict unresolved step policy failure
 * 2 - CLI usage, configuration, parse, or security validation error
 * 3 - AI provider authentication, network, quota, or schema error
 * 4 - Self-repair attempted but failed to heal the suite
 */
export const EXIT_CODES = {
  SUCCESS: 0,
  TEST_OR_RESOLUTION_FAILURE: 1,
  CONFIG_OR_USAGE_ERROR: 2,
  PROVIDER_ERROR: 3,
  REPAIR_FAILED: 4,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

export class SentinelError extends Error {
  public readonly code: SentinelErrorCode;
  public readonly exitCode: ExitCode;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: SentinelErrorCode,
    message: string,
    options: { exitCode?: ExitCode; details?: Record<string, unknown>; cause?: unknown } = {}
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "SentinelError";
    this.code = code;
    this.exitCode = options.exitCode ?? defaultExitCodeFor(code);
    this.details = options.details;
  }
}

function defaultExitCodeFor(code: SentinelErrorCode): ExitCode {
  switch (code) {
    case "CONFIG_ERROR":
    case "PARSE_ERROR":
    case "SECURITY_ERROR":
      return EXIT_CODES.CONFIG_OR_USAGE_ERROR;
    case "PROVIDER_ERROR":
      return EXIT_CODES.PROVIDER_ERROR;
    case "REPAIR_ERROR":
      return EXIT_CODES.REPAIR_FAILED;
    case "CRAWL_ERROR":
    case "RESOLUTION_ERROR":
    case "EXECUTION_ERROR":
    default:
      return EXIT_CODES.TEST_OR_RESOLUTION_FAILURE;
  }
}

export class ConfigError extends SentinelError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super("CONFIG_ERROR", message, { exitCode: EXIT_CODES.CONFIG_OR_USAGE_ERROR, details, cause });
    this.name = "ConfigError";
  }
}

export class ParseError extends SentinelError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super("PARSE_ERROR", message, { exitCode: EXIT_CODES.CONFIG_OR_USAGE_ERROR, details, cause });
    this.name = "ParseError";
  }
}

export class CrawlError extends SentinelError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super("CRAWL_ERROR", message, { exitCode: EXIT_CODES.TEST_OR_RESOLUTION_FAILURE, details, cause });
    this.name = "CrawlError";
  }
}

export class ProviderError extends SentinelError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super("PROVIDER_ERROR", message, { exitCode: EXIT_CODES.PROVIDER_ERROR, details, cause });
    this.name = "ProviderError";
  }
}

export class ResolutionError extends SentinelError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super("RESOLUTION_ERROR", message, { exitCode: EXIT_CODES.TEST_OR_RESOLUTION_FAILURE, details, cause });
    this.name = "ResolutionError";
  }
}

export class ExecutionError extends SentinelError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super("EXECUTION_ERROR", message, { exitCode: EXIT_CODES.TEST_OR_RESOLUTION_FAILURE, details, cause });
    this.name = "ExecutionError";
  }
}

export class RepairError extends SentinelError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super("REPAIR_ERROR", message, { exitCode: EXIT_CODES.REPAIR_FAILED, details, cause });
    this.name = "RepairError";
  }
}

export class SecurityError extends SentinelError {
  constructor(message: string, details?: Record<string, unknown>, cause?: unknown) {
    super("SECURITY_ERROR", message, { exitCode: EXIT_CODES.CONFIG_OR_USAGE_ERROR, details, cause });
    this.name = "SecurityError";
  }
}
