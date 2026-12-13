import { ProviderError } from "../../core/errors/index.js";
import { ResilientHttpClient } from "../http.js";
import type { ILLMTransport, LLMCompletionRequest, LLMCompletionResponse } from "../base.js";

export interface OpenAICompatibleConfig {
  name: string;
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  maxRetries?: number;
  extraHeaders?: Record<string, string>;
  supportsJsonObjectFormat?: boolean;
}

export class OpenAICompatibleTransport implements ILLMTransport {
  public readonly name: string;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly http: ResilientHttpClient;
  private readonly extraHeaders: Record<string, string>;
  private readonly supportsJsonObjectFormat: boolean;

  constructor(config: OpenAICompatibleConfig) {
    this.name = config.name;
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.http = new ResilientHttpClient({
      timeoutMs: config.timeoutMs,
      maxRetries: config.maxRetries,
    });
    this.extraHeaders = config.extraHeaders ?? {};
    this.supportsJsonObjectFormat = config.supportsJsonObjectFormat ?? true;
  }

  async complete(request: LLMCompletionRequest): Promise<LLMCompletionResponse> {
    const endpoint = `${this.baseUrl}/chat/completions`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...this.extraHeaders,
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    const body: Record<string, unknown> = {
      model: request.model,
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.prompt },
      ],
      temperature: request.temperature ?? 0.1,
      max_tokens: request.maxTokens ?? 2048,
    };

    if (request.jsonMode && this.supportsJsonObjectFormat) {
      body.response_format = { type: "json_object" };
    }

    const res = await this.http.request(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    let data: {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      };
    };

    try {
      data = JSON.parse(res.text);
    } catch (err) {
      throw new ProviderError(`${this.name} returned non-JSON HTTP response`, {}, err);
    }

    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new ProviderError(`${this.name} returned empty completion choices`);
    }

    return {
      content,
      promptTokens: data.usage?.prompt_tokens ?? 0,
      completionTokens: data.usage?.completion_tokens ?? 0,
      cachedTokens: data.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      retries: res.retries,
    };
  }
}
