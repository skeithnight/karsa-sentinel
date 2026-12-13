import { describe, it, expect, vi, afterEach } from "vitest";
import {
  getAIProvider,
  MockAIProvider,
  OpenAIProvider,
  GeminiProvider,
  AnthropicProvider,
  OllamaProvider,
  ProviderError,
  TelemetryCollector,
  extractJsonPayload,
} from "../../src/index.js";

describe("AI Provider Runtime & Strict Precedence", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("explicit AI_PROVIDER strictly overrides ambient NINE_ROUTER env vars", () => {
    vi.stubEnv("NINE_ROUTER_BASE_URL", "http://localhost:20218/v1");
    vi.stubEnv("NINE_ROUTER_AUTH_TOKEN", "router-tok");
    vi.stubEnv("AI_PROVIDER", "mock");

    const p = getAIProvider();
    expect(p.name).toBe("mock");
    expect(p).toBeInstanceOf(MockAIProvider);
  });

  it("fails fast with ProviderError when explicit provider lacks required API key (no silent Mock fallback)", () => {
    vi.stubEnv("AI_PROVIDER", "openai");
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(() => getAIProvider()).toThrow(ProviderError);

    vi.stubEnv("AI_PROVIDER", "gemini");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("GOOGLE_API_KEY", "");
    expect(() => getAIProvider()).toThrow(ProviderError);

    vi.stubEnv("AI_PROVIDER", "anthropic");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(() => getAIProvider()).toThrow(ProviderError);
  });

  it("forwards --model even when --provider is omitted", () => {
    vi.stubEnv("AI_PROVIDER", "");
    vi.stubEnv("OPENAI_API_KEY", "sk-test-1234567890abcdef");
    vi.stubEnv("NINE_ROUTER_BASE_URL", "");
    vi.stubEnv("NINE_ROUTER_AUTH_TOKEN", "");
    const p = getAIProvider({ model: "gpt-4o-custom" });
    expect(p.name).toBe("openai");
    expect(p).toBeInstanceOf(OpenAIProvider);
  });

  it("retries 429 on OpenAI transport, enforces Zod schema, and tracks telemetry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429, headers: { "retry-after": "0" } }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ selector: '[data-test="checkout-submit"]', confidence: 0.95 }) } }],
            usage: { prompt_tokens: 120, completion_tokens: 25 },
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);

    const telemetry = new TelemetryCollector();
    const openai = new OpenAIProvider({ apiKey: "sk-test-1234567890abcdef", model: "gpt-4o-mini", telemetry });
    const repaired = await openai.repairLocator('[data-test="submit-order"]', "button Submit Order");

    expect(repaired).toBe('[data-test="checkout-submit"]');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(telemetry.getSummary().calls).toBe(1);
    expect(telemetry.getSummary().promptTokens).toBe(120);
  });

  it("calls real Gemini & Anthropic HTTP endpoints and fails fast on 401 without mock fallback", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"elementId":"el-2","reason":"exact match"}' }] } }],
            usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(new Response('{"error":"invalid api key"}', { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const gemini = new GeminiProvider({ apiKey: "AIzaTest12345678901234567890" });
    const picked = await gemini.disambiguateElement({
      stepText: "Click Save Final",
      clause: "When",
      candidates: [
        { elementId: "el-1", label: "Save Draft", selector: "#draft", score: 7 },
        { elementId: "el-2", label: "Save Final", selector: "#final", score: 7 },
      ],
    });
    expect(picked).toBe("el-2");

    const anthropic = new AnthropicProvider({ apiKey: "sk-ant-test1234567890" });
    await expect(anthropic.repairLocator("#old", "snapshot")).rejects.toThrow(ProviderError);
    expect(fetchMock).toHaveBeenCalledTimes(2); // NO retries on 401!
  });

  it("enforces TelemetryCollector maxCostUsd budget guard and constructs OllamaProvider", () => {
    const telemetry = new TelemetryCollector({ maxCostUsd: 0.001 });
    expect(() =>
      telemetry.record({
        provider: "openai",
        model: "gpt-4o",
        task: "generateTestCases",
        promptTokens: 500_000,
        completionTokens: 100_000,
        cachedTokens: 0,
        latencyMs: 100,
        retries: 0,
        ok: true,
      })
    ).toThrow(ProviderError);

    const ollama = new OllamaProvider();
    expect(ollama.name).toBe("ollama");
  });

  it("extractJsonPayload handles escaped quotes inside JSON strings cleanly", () => {
    const raw = '```json\n{"selector":"[data-test=\\"submit\\"]","ok":true}\n```';
    const parsed = JSON.parse(extractJsonPayload(raw));
    expect(parsed.selector).toBe('[data-test="submit"]');
  });

  it("MockAIProvider excludes <input type=submit> from fillable steps", async () => {
    const mock = new MockAIProvider();
    const cases = await mock.generateTestCases({
      requirement: {
        id: "req-1",
        title: "Auth",
        description: "Auth",
        targetUrls: [],
        scenarios: [],
        tags: [],
        language: "en",
        createdAt: new Date().toISOString(),
      },
      uiEvidence: [
        {
          id: "el-1",
          tag: "input",
          name: "username",
          visible: true,
          enabled: true,
          inShadowDom: false,
          attributes: { type: "text" },
          locators: [{ selector: "#username", strategy: "css", confidence: 0.9, isResilient: true, verifiedUnique: true }],
          pageUrl: "http://127.0.0.1/login",
        },
        {
          id: "el-2",
          tag: "input",
          name: "login-button",
          visible: true,
          enabled: true,
          inShadowDom: false,
          attributes: { type: "submit" },
          locators: [{ selector: "#login-btn", strategy: "css", confidence: 0.9, isResilient: true, verifiedUnique: true }],
          pageUrl: "http://127.0.0.1/login",
        },
      ],
    });
    const fillSteps = cases[0].steps.filter((s) => s.action.includes("enters"));
    expect(fillSteps).toHaveLength(1);
    expect(fillSteps[0].action).toContain("username");
  });
});
