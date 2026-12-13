# Configuration Reference

Create `sentinel.config.json` (or `sentinel.config.ts` using `defineSentinelConfig`).

## Precedence Order

1. CLI flags (`--url`, `--mode`, `--provider`, `--storage-state`, etc.)
2. Environment variables (`BASE_URL`, `AI_PROVIDER`, `PLAYWRIGHT_HEADLESS`, `PLAYWRIGHT_TIMEOUT`, etc.)
3. Active environment profile (`--env staging`)
4. `sentinel.config.json` / `sentinel.config.ts`
5. Built-in defaults

## Example `sentinel.config.json`

```json
{
  "mode": "enterprise",
  "exploreMode": "live",
  "baseUrl": "http://localhost:3000",
  "testIdAttribute": "data-test",
  "dirs": {
    "output": "generated",
    "features": "features",
    "pages": "src/pages",
    "steps": "src/steps",
    "fixtures": "src/fixtures",
    "cache": ".sentinel",
    "reports": "sentinel-reports"
  },
  "ai": {
    "provider": "openai",
    "fastModel": "gpt-4o-mini",
    "strongModel": "gpt-4o",
    "timeoutMs": 45000,
    "maxRetries": 3,
    "maxCostUsd": 0.25
  },
  "browser": {
    "headless": true,
    "timeoutMs": 30000
  },
  "resolution": {
    "policy": "strict",
    "useAiTieBreaker": true
  },
  "repair": {
    "mode": "off",
    "maxAttempts": 2
  },
  "environments": {
    "staging": {
      "baseUrl": "https://staging.example.com",
      "storageState": ".sentinel/staging-auth.json",
      "timeoutMs": 45000
    }
  }
}
```
