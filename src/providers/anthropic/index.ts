import { ProviderError } from "../../core/errors/index.js";
import { BaseLLMProvider, type ILLMTransport, type LLMCompletionRequest, type LLMCompletionResponse } from "../base.js";
import { ResilientHttpClient } from "../http.js";
import type { TelemetryCollector } from "../telemetry.js";

export interface AnthropicProviderOptions {
  apiKey?: string;
  model?: string;
  fastModel?: string;
  strongModel?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  telemetry?: TelemetryCollector;
}

class AnthropicTransport implements ILLMTransport {
  public readonly name = "anthropic";
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly http: ResilientHttpClient;

  constructor(config: { apiKey: string; baseUrl: string; timeoutMs?: number; maxRetries?: number }) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.http = new ResilientHttpClient({ timeoutMs: config.timeoutMs, maxRetries: config.maxRetries });
  }

  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const endpoint = `${this.baseUrl}/messages`;
    const body = {
      model: request.model,
      max_tokens: request.maxTokens ?? 2048,
      temperature: request.temperature ?? 0.1,
      system: request.system,
      messages: [{ role: "user", content: request.prompt }],
    };

    const res = await this.http.request(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
    });

    let data: {
      content?: Array<{ type?: string; text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number };
    };

    try {
      data = JSON.parse(res.text);
    } catch (err) {
      throw new ProviderError("Anthropic returned non-JSON HTTP response", {}, err);
    }

    const text = data.content?.filter((c) => c.type === "text").map((c) => c.text || "").join("") || "";
    if (!text) {
      throw new ProviderError("Anthropic returned empty content blocks");
    }

    return {
      content: text,
      promptTokens: data.usage?.input_tokens ?? 0,
      completionTokens: data.usage?.output_tokens ?? 0,
      cachedTokens: data.usage?.cache_read_input_tokens ?? 0,
      retries: res.retries,
    };
  }
}

export class AnthropicProvider extends BaseLLMProvider {
  constructor(options: AnthropicProviderOptions = {}) {
    const apiKey = options.apiKey || process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new ProviderError(
        'AnthropicProvider requires ANTHROPIC_API_KEY. Set ANTHROPIC_API_KEY or pass "--provider mock".'
      );
    }

    const baseUrl = options.baseUrl || "https://api.anthropic.com/v1";
    const defaultModel = options.model || process.env.AI_MODEL || "claude-3-5-haiku-latest";

    super({
      transport: new AnthropicTransport({
        apiKey,
        baseUrl,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
      }),
      fastModel: options.fastModel || process.env.AI_MODEL_FAST || defaultModel,
      strongModel:
        options.strongModel || process.env.AI_MODEL_STRONG || options.model || process.env.AI_MODEL || "claude-sonnet-4-20250514",
      telemetry: options.telemetry,
    });
  }
}
