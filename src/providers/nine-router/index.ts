import { BaseLLMProvider } from "../base.js";
import { OpenAICompatibleTransport } from "../openai-compatible/index.js";
import type { TelemetryCollector } from "../telemetry.js";

export interface NineRouterConfig {
  baseUrl?: string;
  authToken?: string;
  model?: string;
  fastModel?: string;
  strongModel?: string;
  timeoutMs?: number;
  maxRetries?: number;
  telemetry?: TelemetryCollector;
}

export class NineRouterProvider extends BaseLLMProvider {
  constructor(config: NineRouterConfig = {}) {
    const baseUrl = config.baseUrl || process.env.NINE_ROUTER_BASE_URL || "http://localhost:20218/v1";
    const authToken = config.authToken || process.env.NINE_ROUTER_AUTH_TOKEN || "";
    const model = config.model || process.env.NINE_ROUTER_MODEL || process.env.AI_MODEL || "gpt-4o-mini";

    super({
      transport: new OpenAICompatibleTransport({
        name: "9router",
        baseUrl,
        apiKey: authToken || undefined,
        timeoutMs: config.timeoutMs,
        maxRetries: config.maxRetries,
        supportsJsonObjectFormat: false, // Many local/proxy routers strip or reject response_format
      }),
      fastModel: config.fastModel || model,
      strongModel: config.strongModel || model,
      telemetry: config.telemetry,
    });
  }
}
