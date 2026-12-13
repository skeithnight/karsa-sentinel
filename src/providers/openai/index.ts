import { ProviderError } from "../../core/errors/index.js";
import { BaseLLMProvider } from "../base.js";
import { OpenAICompatibleTransport } from "../openai-compatible/index.js";
import type { TelemetryCollector } from "../telemetry.js";

export interface OpenAIProviderOptions {
  apiKey?: string;
  model?: string;
  fastModel?: string;
  strongModel?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  telemetry?: TelemetryCollector;
}

export class OpenAIProvider extends BaseLLMProvider {
  constructor(apiKeyOrOptions?: string | OpenAIProviderOptions, modelArg?: string) {
    const opts: OpenAIProviderOptions =
      typeof apiKeyOrOptions === "string"
        ? { apiKey: apiKeyOrOptions, model: modelArg }
        : apiKeyOrOptions ?? {};

    const apiKey = opts.apiKey || process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new ProviderError(
        'OpenAIProvider requires OPENAI_API_KEY. Set OPENAI_API_KEY or pass "--provider mock" for offline runs.'
      );
    }

    const baseUrl = opts.baseUrl || process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
    const defaultModel = opts.model || process.env.AI_MODEL || "gpt-4o-mini";

    super({
      transport: new OpenAICompatibleTransport({
        name: "openai",
        baseUrl,
        apiKey,
        timeoutMs: opts.timeoutMs,
        maxRetries: opts.maxRetries,
        supportsJsonObjectFormat: true,
      }),
      fastModel: opts.fastModel || process.env.AI_MODEL_FAST || defaultModel,
      strongModel: opts.strongModel || process.env.AI_MODEL_STRONG || opts.model || process.env.AI_MODEL || "gpt-4o",
      telemetry: opts.telemetry,
    });
  }
}
