import type { IAIProvider } from "../../core/contracts/index.js";
import { ProviderError } from "../../core/errors/index.js";
import { NineRouterProvider } from "../nine-router/index.js";
import { OpenAIProvider } from "../openai/index.js";
import { GeminiProvider } from "../gemini/index.js";
import { AnthropicProvider } from "../anthropic/index.js";
import { OllamaProvider } from "../ollama/index.js";
import { MockAIProvider } from "../mock/index.js";
import { BaseLLMProvider } from "../base.js";
import { OpenAICompatibleTransport } from "../openai-compatible/index.js";
import type { TelemetryCollector } from "../telemetry.js";

export { MockAIProvider } from "../mock/index.js";

export type ProviderName =
  | "openai"
  | "gemini"
  | "anthropic"
  | "ollama"
  | "openai-compatible"
  | "9router"
  | "mock";

export interface GetAIProviderOptions {
  provider?: string;
  model?: string;
  fastModel?: string;
  strongModel?: string;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  maxRetries?: number;
  telemetry?: TelemetryCollector;
}

/**
 * Strict precedence AI provider resolver:
 * 1. Explicit options.provider (CLI / programmatic)
 * 2. AI_PROVIDER environment variable
 * 3. Single-credential auto-detection (OpenAI -> Gemini -> Anthropic -> 9Router -> Ollama)
 * 4. Fails loudly with ProviderError (exit code 3) unless `mock` is explicitly requested or no provider env is configured for offline mode.
 */
export function getAIProvider(options: GetAIProviderOptions = {}): IAIProvider {
  const explicit = (options.provider || process.env.AI_PROVIDER || "").trim().toLowerCase();

  if (explicit) {
    return createProviderByName(explicit, options);
  }

  // Auto-detect only when neither options.provider nor AI_PROVIDER is set
  if (process.env.OPENAI_API_KEY) return createProviderByName("openai", options);
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) return createProviderByName("gemini", options);
  if (process.env.ANTHROPIC_API_KEY) return createProviderByName("anthropic", options);
  if (process.env.NINE_ROUTER_AUTH_TOKEN || process.env.NINE_ROUTER_BASE_URL) {
    return createProviderByName("9router", options);
  }
  if (process.env.OLLAMA_BASE_URL) return createProviderByName("ollama", options);

  return new MockAIProvider();
}

function createProviderByName(name: string, options: GetAIProviderOptions): IAIProvider {
  switch (name) {
    case "mock":
      return new MockAIProvider();

    case "openai":
      return new OpenAIProvider({
        apiKey: options.apiKey,
        model: options.model,
        fastModel: options.fastModel,
        strongModel: options.strongModel,
        baseUrl: options.baseUrl,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        telemetry: options.telemetry,
      });

    case "gemini":
      return new GeminiProvider({
        apiKey: options.apiKey,
        model: options.model,
        fastModel: options.fastModel,
        strongModel: options.strongModel,
        baseUrl: options.baseUrl,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        telemetry: options.telemetry,
      });

    case "anthropic":
      return new AnthropicProvider({
        apiKey: options.apiKey,
        model: options.model,
        fastModel: options.fastModel,
        strongModel: options.strongModel,
        baseUrl: options.baseUrl,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        telemetry: options.telemetry,
      });

    case "ollama":
      return new OllamaProvider({
        baseUrl: options.baseUrl,
        model: options.model,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        telemetry: options.telemetry,
      });

    case "9router":
      return new NineRouterProvider({
        baseUrl: options.baseUrl,
        authToken: options.apiKey,
        model: options.model,
        fastModel: options.fastModel,
        strongModel: options.strongModel,
        timeoutMs: options.timeoutMs,
        maxRetries: options.maxRetries,
        telemetry: options.telemetry,
      });

    case "openai-compatible": {
      const baseUrl = options.baseUrl || process.env.OPENAI_BASE_URL;
      if (!baseUrl) {
        throw new ProviderError(
          'Provider "openai-compatible" requires OPENAI_BASE_URL (or config ai.baseUrl).'
        );
      }
      const model = options.model || process.env.AI_MODEL || "gpt-4o-mini";
      return new BaseLLMProvider({
        transport: new OpenAICompatibleTransport({
          name: "openai-compatible",
          baseUrl,
          apiKey: options.apiKey || process.env.OPENAI_API_KEY,
          timeoutMs: options.timeoutMs,
          maxRetries: options.maxRetries,
        }),
        fastModel: options.fastModel || model,
        strongModel: options.strongModel || model,
        telemetry: options.telemetry,
      });
    }

    default:
      throw new ProviderError(
        `Unknown AI provider "${name}". Supported: openai, gemini, anthropic, ollama, openai-compatible, 9router, mock.`
      );
  }
}
