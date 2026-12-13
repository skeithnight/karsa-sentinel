import type { TelemetrySummary } from "../core/schemas/index.js";
import type { SentinelEventBus } from "../core/events/index.js";
import { ProviderError } from "../core/errors/index.js";

export interface TelemetryRecord {
  provider: string;
  model: string;
  task: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  latencyMs: number;
  retries: number;
  estimatedCostUsd: number;
  ok: boolean;
}

// Conservative reference per-1M-token rates (USD) for rough budget guardrails
const MODEL_RATES_PER_1M: Array<{ match: RegExp; input: number; output: number }> = [
  { match: /gpt-4o-mini/i, input: 0.15, output: 0.6 },
  { match: /gpt-4o/i, input: 2.5, output: 10.0 },
  { match: /gemini-2\.5-flash|gemini-2\.0-flash/i, input: 0.15, output: 0.6 },
  { match: /gemini-2\.5-pro|gemini-1\.5-pro/i, input: 1.25, output: 5.0 },
  { match: /claude-3-5-haiku|claude-haiku/i, input: 0.8, output: 4.0 },
  { match: /claude-sonnet|claude-3-5-sonnet/i, input: 3.0, output: 15.0 },
  { match: /ollama|mock|local/i, input: 0, output: 0 },
];

export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number): number {
  const rate = MODEL_RATES_PER_1M.find((r) => r.match.test(model));
  if (!rate) return 0;
  const cost = (promptTokens / 1_000_000) * rate.input + (completionTokens / 1_000_000) * rate.output;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export class TelemetryCollector {
  private records: TelemetryRecord[] = [];
  private readonly maxCostUsd?: number;
  private readonly events?: SentinelEventBus;

  constructor(options: { maxCostUsd?: number; events?: SentinelEventBus } = {}) {
    this.maxCostUsd = options.maxCostUsd;
    this.events = options.events;
  }

  record(entry: Omit<TelemetryRecord, "estimatedCostUsd"> & { estimatedCostUsd?: number }): TelemetryRecord {
    const cost =
      entry.estimatedCostUsd ?? estimateCostUsd(entry.model, entry.promptTokens, entry.completionTokens);
    const full: TelemetryRecord = { ...entry, estimatedCostUsd: cost };
    this.records.push(full);
    this.events?.emit("telemetry:call", {
      provider: full.provider,
      model: full.model,
      task: full.task,
      promptTokens: full.promptTokens,
      completionTokens: full.completionTokens,
      latencyMs: full.latencyMs,
      estimatedCostUsd: full.estimatedCostUsd,
      ok: full.ok,
    });

    if (this.maxCostUsd !== undefined) {
      const total = this.getSummary().estimatedCostUsd;
      if (total > this.maxCostUsd) {
        throw new ProviderError(
          `AI budget guard exceeded: estimated cost $${total.toFixed(4)} > limit $${this.maxCostUsd.toFixed(4)}`,
          { estimatedCostUsd: total, maxCostUsd: this.maxCostUsd }
        );
      }
    }

    return full;
  }

  getRecords(): TelemetryRecord[] {
    return [...this.records];
  }

  getSummary(): TelemetrySummary {
    return this.records.reduce<TelemetrySummary>(
      (acc, r) => ({
        calls: acc.calls + 1,
        promptTokens: acc.promptTokens + r.promptTokens,
        completionTokens: acc.completionTokens + r.completionTokens,
        cachedTokens: acc.cachedTokens + r.cachedTokens,
        totalLatencyMs: acc.totalLatencyMs + r.latencyMs,
        estimatedCostUsd: Math.round((acc.estimatedCostUsd + r.estimatedCostUsd) * 1_000_000) / 1_000_000,
      }),
      {
        calls: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        totalLatencyMs: 0,
        estimatedCostUsd: 0,
      }
    );
  }
}
