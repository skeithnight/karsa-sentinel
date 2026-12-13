import { ProviderError } from "../../core/errors/index.js";
import { BaseLLMProvider, type ILLMTransport, type LLMCompletionRequest, type LLMCompletionResponse } from "../base.js";
import { ResilientHttpClient } from "../http.js";
import type { TelemetryCollector } from "../telemetry.js";

export interface GeminiProviderOptions {
  apiKey?: string;
  model?: string;
  fastModel?: string;
  strongModel?: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  telemetry?: TelemetryCollector;
}

class GeminiTransport implements ILLMTransport {
  public readonly name = "gemini";
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly http: ResilientHttpClient;

  constructor(config: { apiKey: string; baseUrl: string; timeoutMs?: number; maxRetries?: number }) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.http = new ResilientHttpClient({ timeoutMs: config.timeoutMs, maxRetries: config.maxRetries });
  }

  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const endpoint = `${this.baseUrl}/models/${encodeURIComponent(request.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const body = {
      systemInstruction: {
        parts: [{ text: request.system }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: request.prompt }],
        },
      ],
      generationConfig: {
        temperature: request.temperature ?? 0.1,
        maxOutputTokens: request.maxTokens ?? 2048,
        ...(request.jsonMode ? { responseMimeType: "application/json" } : {}),
      },
    };

    const res = await this.http.request(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    let data: {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; cachedContentTokenCount?: number };
    };

    try {
      data = JSON.parse(res.text);
    } catch (err) {
      throw new ProviderError("Gemini returned non-JSON HTTP response", {}, err);
    }

    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
    if (!text) {
      throw new ProviderError(
        `Gemini returned empty output (finishReason: ${data.candidates?.[0]?.finishReason || "unknown"})`
      );
    }

    return {
      content: text,
      promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
      completionTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
      cachedTokens: data.usageMetadata?.cachedContentTokenCount ?? 0,
      retries: res.retries,
    };
  }
}

export class GeminiProvider extends BaseLLMProvider {
  constructor(apiKeyOrOptions?: string | GeminiProviderOptions, modelArg?: string) {
    const opts: GeminiProviderOptions =
      typeof apiKeyOrOptions === "string"
        ? { apiKey: apiKeyOrOptions, model: modelArg }
        : apiKeyOrOptions ?? {};

    const apiKey = opts.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      throw new ProviderError(
        'GeminiProvider requires GEMINI_API_KEY (or GOOGLE_API_KEY). Set GEMINI_API_KEY or pass "--provider mock".'
      );
    }

    const baseUrl = opts.baseUrl || "https://generativelanguage.googleapis.com/v1beta";
    const defaultModel = opts.model || process.env.AI_MODEL || "gemini-2.5-flash";

    super({
      transport: new GeminiTransport({
        apiKey,
        baseUrl,
        timeoutMs: opts.timeoutMs,
        maxRetries: opts.maxRetries,
      }),
      fastModel: opts.fastModel || process.env.AI_MODEL_FAST || defaultModel,
      strongModel: opts.strongModel || process.env.AI_MODEL_STRONG || opts.model || process.env.AI_MODEL || "gemini-2.5-pro",
      telemetry: opts.telemetry,
    });
  }
}
