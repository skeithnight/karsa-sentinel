import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { ConfigError } from "../errors/index.js";

export const EnvironmentProfileSchema = z.object({
  baseUrl: z.string().url().optional(),
  storageState: z.string().optional(),
  extraHTTPHeaders: z.record(z.string()).default({}),
  timeoutMs: z.number().int().positive().optional(),
});

export const SentinelConfigSchema = z.object({
  mode: z.enum(["enterprise", "standalone"]).default("enterprise"),
  exploreMode: z.enum(["live", "static"]).default("live"),
  baseUrl: z.string().optional(),
  testIdAttribute: z.string().default("data-test"),
  dirs: z
    .object({
      output: z.string().default("generated"),
      features: z.string().default("features"),
      pages: z.string().default("src/pages"),
      steps: z.string().default("src/steps"),
      fixtures: z.string().default("src/fixtures"),
      cache: z.string().default(".sentinel"),
      reports: z.string().default("sentinel-reports"),
    })
    .default({}),
  ai: z
    .object({
      provider: z
        .enum(["openai", "gemini", "anthropic", "ollama", "openai-compatible", "9router", "mock"])
        .optional(),
      model: z.string().optional(),
      fastModel: z.string().optional(),
      strongModel: z.string().optional(),
      baseUrl: z.string().optional(),
      timeoutMs: z.number().int().positive().default(45000),
      maxRetries: z.number().int().min(0).max(5).default(3),
      maxCostUsd: z.number().positive().optional(),
      allowMockFallback: z.boolean().default(false),
    })
    .default({}),
  browser: z
    .object({
      headless: z.boolean().default(true),
      timeoutMs: z.number().int().positive().default(30000),
      storageState: z.string().optional(),
      extraHTTPHeaders: z.record(z.string()).default({}),
    })
    .default({}),
  resolution: z
    .object({
      policy: z.enum(["strict", "warn"]).default("strict"),
      useAiTieBreaker: z.boolean().default(true),
      interactive: z.boolean().default(false),
    })
    .default({}),
  codegen: z
    .object({
      strategy: z.enum(["merge", "overwrite", "split"]).default("merge"),
      moduleFormat: z.enum(["auto", "esm", "cjs"]).default("auto"),
      errorSelector: z.string().default('[role="alert"], [data-test="error"], .error-message'),
      titleSelector: z.string().default('h1, [data-test="title"], [role="heading"]'),
    })
    .default({}),
  repair: z
    .object({
      mode: z.enum(["off", "suggest", "apply"]).default("off"),
      maxAttempts: z.number().int().min(1).max(5).default(2),
    })
    .default({}),
  environments: z.record(EnvironmentProfileSchema).default({}),
});

export type SentinelConfig = z.infer<typeof SentinelConfigSchema>;
export type SentinelUserConfig = z.input<typeof SentinelConfigSchema>;

export function defineSentinelConfig(config: SentinelUserConfig): SentinelUserConfig {
  return config;
}

export interface LoadConfigOptions {
  cwd?: string;
  configPath?: string;
  envProfile?: string;
  overrides?: Partial<SentinelUserConfig>;
}

function deepMerge<T extends Record<string, unknown>>(base: T, override: Record<string, unknown>): T {
  const result: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue;
    if (
      v !== null &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      result[k] !== null &&
      typeof result[k] === "object" &&
      !Array.isArray(result[k])
    ) {
      result[k] = deepMerge(result[k] as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      result[k] = v;
    }
  }
  return result as T;
}

async function loadConfigFile(cwd: string, explicitPath?: string): Promise<Record<string, unknown>> {
  const candidates = explicitPath
    ? [path.resolve(cwd, explicitPath)]
    : [
        path.resolve(cwd, "sentinel.config.json"),
        path.resolve(cwd, "sentinel.config.mjs"),
        path.resolve(cwd, "sentinel.config.js"),
        path.resolve(cwd, "sentinel.config.ts"),
      ];

  for (const filePath of candidates) {
    try {
      await fs.access(filePath);
    } catch {
      if (explicitPath) {
        throw new ConfigError(`Configuration file not found: ${filePath}`);
      }
      continue;
    }

    try {
      if (filePath.endsWith(".json")) {
        const raw = await fs.readFile(filePath, "utf-8");
        return JSON.parse(raw) as Record<string, unknown>;
      }
      const mod = await import(pathToFileURL(filePath).href);
      return (mod.default ?? mod) as Record<string, unknown>;
    } catch (err) {
      throw new ConfigError(`Failed to load configuration file "${filePath}": ${(err as Error).message}`, { filePath }, err);
    }
  }

  return {};
}

function readEnvConfig(): Record<string, unknown> {
  const providerRaw = process.env.AI_PROVIDER?.trim().toLowerCase();
  const validProviders = new Set(["openai", "gemini", "anthropic", "ollama", "openai-compatible", "9router", "mock"]);
  const provider = providerRaw && validProviders.has(providerRaw) ? providerRaw : undefined;

  const timeoutRaw = process.env.PLAYWRIGHT_TIMEOUT ? Number.parseInt(process.env.PLAYWRIGHT_TIMEOUT, 10) : undefined;
  const maxAttemptsRaw = process.env.MAX_REPAIR_ATTEMPTS ? Number.parseInt(process.env.MAX_REPAIR_ATTEMPTS, 10) : undefined;
  const repairModeRaw = process.env.SENTINEL_REPAIR_MODE?.trim().toLowerCase();
  const repairMode =
    repairModeRaw === "off" || repairModeRaw === "suggest" || repairModeRaw === "apply"
      ? repairModeRaw
      : undefined;

  return {
    baseUrl: process.env.BASE_URL || undefined,
    testIdAttribute: process.env.SENTINEL_TEST_ID_ATTR || undefined,
    ai: {
      provider,
      model: process.env.AI_MODEL || undefined,
      fastModel: process.env.AI_MODEL_FAST || undefined,
      strongModel: process.env.AI_MODEL_STRONG || undefined,
      baseUrl: process.env.OPENAI_BASE_URL || process.env.OLLAMA_BASE_URL || undefined,
    },
    browser: {
      headless:
        process.env.PLAYWRIGHT_HEADLESS !== undefined
          ? process.env.PLAYWRIGHT_HEADLESS !== "false"
          : undefined,
      timeoutMs: timeoutRaw && Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : undefined,
      storageState: process.env.SENTINEL_STORAGE_STATE || undefined,
    },
    repair: {
      mode: repairMode,
      maxAttempts: maxAttemptsRaw && Number.isFinite(maxAttemptsRaw) ? maxAttemptsRaw : undefined,
    },
  };
}

/**
 * Loads Sentinel configuration with strict precedence:
 * CLI / explicit overrides > Environment Variables > Environment Profile > Config File > Defaults
 */
export async function loadSentinelConfig(options: LoadConfigOptions = {}): Promise<SentinelConfig> {
  const cwd = options.cwd || process.cwd();
  const fileConfig = await loadConfigFile(cwd, options.configPath);
  const envConfig = readEnvConfig();

  let merged = deepMerge(fileConfig, envConfig);

  // Apply named environment profile if requested (--env staging)
  if (options.envProfile) {
    const envs = (fileConfig.environments as Record<string, Record<string, unknown>> | undefined) || {};
    const profile = envs[options.envProfile];
    if (!profile) {
      throw new ConfigError(
        `Environment profile "${options.envProfile}" not found in sentinel config. Available: ${Object.keys(envs).join(", ") || "none"}`
      );
    }
    merged = deepMerge(merged, {
      baseUrl: profile.baseUrl,
      browser: {
        storageState: profile.storageState,
        extraHTTPHeaders: profile.extraHTTPHeaders,
        timeoutMs: profile.timeoutMs,
      },
    });
  }

  if (options.overrides) {
    merged = deepMerge(merged, options.overrides as Record<string, unknown>);
  }

  const parsed = SentinelConfigSchema.safeParse(merged);
  if (!parsed.success) {
    throw new ConfigError(
      `Invalid Sentinel configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      { issues: parsed.error.issues }
    );
  }

  return parsed.data;
}
