# AI Providers

Structured `.md`, `.feature`, and `.csv` specs compile **without an LLM** (`AI_PROVIDER=mock`). Configure any provider below for freeform PRD extraction, bounded ambiguity tie-breaking, or live locator repair proposals:

## Supported Providers

1. **OpenAI (`AI_PROVIDER=openai`)**: Requires `OPENAI_API_KEY`. Defaults: `gpt-4o-mini` (fast), `gpt-4o` (strong).
2. **Google Gemini (`AI_PROVIDER=gemini`)**: Requires `GEMINI_API_KEY` (or `GOOGLE_API_KEY`). Defaults: `gemini-2.5-flash` (fast), `gemini-2.5-pro` (strong).
3. **Anthropic Claude (`AI_PROVIDER=anthropic`)**: Requires `ANTHROPIC_API_KEY`. Defaults: `claude-3-5-haiku-latest` (fast), `claude-sonnet-4-20250514` (strong).
4. **Ollama (`AI_PROVIDER=ollama`)**: Local endpoint `OLLAMA_BASE_URL` (default `http://localhost:11434/v1`), model `OLLAMA_MODEL` (`llama3.2`).
5. **OpenAI-Compatible (`AI_PROVIDER=openai-compatible`)**: Set `OPENAI_BASE_URL` (OpenRouter, LiteLLM, Azure, vLLM, LM Studio) + optional `OPENAI_API_KEY`.
6. **9Router (`AI_PROVIDER=9router`)**: Set `NINE_ROUTER_BASE_URL` + optional `NINE_ROUTER_AUTH_TOKEN`.
7. **Mock (`AI_PROVIDER=mock`)**: Deterministic zero-cost offline provider.

## Reliability Guarantees

- **Strict Precedence:** Explicit `--provider` / `AI_PROVIDER` always overrides ambient `NINE_ROUTER_*` variables.
- **No Silent Mock Degradation:** Invalid keys (`401`/`403`) or outages throw `ProviderError` (exit code `3`).
- **Retries & Backoff:** Automatic exponential backoff with jitter on `429` / `5xx` honoring `Retry-After`.
- **Structured Validation:** Zod schema validation with 1 automatic validation-repair retry on malformed JSON.
- **Budget Guardrails:** Configure `ai.maxCostUsd` in `sentinel.config.json` to abort runaway spend.
