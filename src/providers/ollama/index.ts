import { BaseLLMProvider } from "../base.js";
import { OpenAICompatibleTransport } from "../openai-compatible/index.js";
import type { TelemetryCollector } from "../telemetry.js";

export interface OllamaProviderOptions {
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  telemetry?: TelemetryCollector;
}

export class OllamaProvider extends BaseLLMProvider {
  constructor(options: OllamaProviderOptions = {}) {
    const baseUrl = options.baseUrl || process.env.OLLAMA_BASE_URL || "http://localhost:11434/v1";
    const model = options.model || process.env.OLLAMA_MODEL || process.env.AI_MODEL || "llama3.2";

    super({
      transport: new OpenAICompatibleTransport({
        name: "ollama",
        baseUrl,
        timeoutMs: options.timeoutMs ?? 60000,
        maxRetries: options.maxRetries ?? 1,
        supportsJsonObjectFormat: true,
      }),
      fastModel: model,
      strongModel: model,
      telemetry: options.telemetry,
    });
  }
}
