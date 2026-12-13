import { defaultRedactor, SecretRedactor } from "../security/index.js";

export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

export interface LoggerOptions {
  debug?: boolean;
  silent?: boolean;
  useStderr?: boolean;
  redactor?: SecretRedactor;
}

export class SentinelLogger {
  private static instance: SentinelLogger;
  private isDebugEnabled = false;
  private isSilent = false;
  private useStderr = false;
  private redactor: SecretRedactor = defaultRedactor;

  private constructor(options: LoggerOptions = {}) {
    this.isDebugEnabled =
      options.debug ??
      (process.env.DEBUG === "true" || process.env.SENTINEL_DEBUG === "true");
    this.isSilent = options.silent ?? false;
    this.useStderr = options.useStderr ?? false;
    if (options.redactor) this.redactor = options.redactor;
  }

  static getInstance(): SentinelLogger {
    if (!SentinelLogger.instance) {
      SentinelLogger.instance = new SentinelLogger();
    }
    return SentinelLogger.instance;
  }

  configure(options: LoggerOptions): void {
    if (options.debug !== undefined) this.isDebugEnabled = options.debug;
    if (options.silent !== undefined) this.isSilent = options.silent;
    if (options.useStderr !== undefined) this.useStderr = options.useStderr;
    if (options.redactor) this.redactor = options.redactor;
  }

  setDebug(enabled: boolean): void {
    this.isDebugEnabled = enabled;
  }

  isDebug(): boolean {
    return this.isDebugEnabled;
  }

  setSilent(silent: boolean): void {
    this.isSilent = silent;
  }

  setUseStderr(useStderr: boolean): void {
    this.useStderr = useStderr;
  }

  private write(line: string): void {
    if (this.isSilent) return;
    const safe = this.redactor.redact(line);
    if (this.useStderr) {
      console.error(safe);
    } else {
      console.log(safe);
    }
  }

  debug(category: string, message: string, data?: unknown): void {
    if (!this.isDebugEnabled || this.isSilent) return;
    const timestamp = new Date().toISOString().split("T")[1]?.slice(0, 8);
    this.write(`\x1b[90m[${timestamp}]\x1b[0m \x1b[35m[DEBUG:${category}]\x1b[0m ${message}`);
    if (data !== undefined) {
      const safeData =
        typeof data === "string"
          ? this.redactor.redact(data)
          : JSON.stringify(this.redactor.redactObject(data), null, 2);
      this.write(`\x1b[90m${safeData}\x1b[0m`);
    }
  }

  info(message: string): void {
    this.write(message);
  }

  step(icon: string, message: string): void {
    this.write(`${icon} ${message}`);
  }

  warn(message: string): void {
    if (this.isSilent) return;
    console.warn(`\x1b[33m⚠️  ${this.redactor.redact(message)}\x1b[0m`);
  }

  error(message: string, error?: unknown): void {
    if (this.isSilent) return;
    console.error(`\x1b[31m❌ ${this.redactor.redact(message)}\x1b[0m`);
    if (error && this.isDebugEnabled) {
      console.error(this.redactor.redactObject(error));
    }
  }
}

export const logger = SentinelLogger.getInstance();
