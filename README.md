<p align="center">
  <img src="https://raw.githubusercontent.com/skeithnight/karsa-sentinel/main/assets/logo.png" alt="Karsa Sentinel Logo" width="160" />
</p>

<h1 align="center">Karsa Sentinel v1.0.0</h1>

<p align="center">
  <strong>AI Proposes. Sentinel Verifies.</strong><br/>
  Evidence-first AI QA compiler that transforms manual test cases & product specs (<code>.csv</code>, <code>.feature</code>, <code>.md</code> — English & Bahasa Indonesia) into live-verified, deterministic <strong>Playwright + BDD + Page Object</strong> suites with <strong>$0 AI cost in CI</strong>.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-1d4ed8?style=flat-square" alt="Version 1.0.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D20.0.0-16a34a?style=flat-square" alt="Node >=20" />
  <img src="https://img.shields.io/badge/playwright-%3E%3D1.50-2ea44f?style=flat-square" alt="Playwright >=1.50" />
  <img src="https://img.shields.io/badge/typescript-5.9-3178c6?style=flat-square" alt="TypeScript 5.9" />
  <img src="https://img.shields.io/badge/license-MIT-64748b?style=flat-square" alt="MIT License" />
</p>

---

## Why Karsa Sentinel?

Runtime AI test wrappers (`ai("click checkout")`) run LLM calls inside CI on every pull request — creating recurring token costs, slow flaky builds, and air-gap failures.

**Karsa Sentinel takes the opposite approach: Compile-Time Verification.**

1. **Ingest what your team already owns** — Manual QA spreadsheets (`.csv` from Excel, TestRail, Qase, TIMS), existing Cucumber `.feature` files, or Markdown specs (supporting both **English** and **Bahasa Indonesia** `Diberikan / Ketika / Maka`).
2. **Execute-then-Compile (`--explore live`)** — Walks your real app step-by-step in Playwright using native **ARIA Snapshots** + interactive DOM discovery (supporting `storageState` auth, modals, `<select>`, checkboxes, and container scoping like `"Add to cart" on "Backpack"`).
3. **Compile Pure, Git-Owned Code** — Emits strict-TypeScript `.feature` specs, route-based Page Objects, idempotent multi-feature fixtures (`pages.generated.ts` + user-owned `base.fixture.ts`), and globally deduplicated `playwright-bdd` steps.
4. **Run Deterministically at `$0` AI Cost in CI** — Generated tests have zero runtime dependency on Karsa Sentinel or any LLM API.

---

## 60-Second Zero-Config Sandbox

Try Karsa Sentinel immediately with **zero API keys** and **zero external URLs** (runs a built-in local HTTP app + Chromium Playwright):

```bash
npx karsa-sentinel demo
```

---

## Quickstart

### 1. Initialize (Safe for Both Greenfield & Existing Playwright Repos)

```bash
npx karsa-sentinel init --yes
npx karsa-sentinel doctor
```

> `init` automatically detects an existing `playwright.config.ts` (**Adopt mode**) and preserves your config and `npm test` script unless `--force` is passed.

### 2. Optional: Save Post-Login Session (`storageState`)

```bash
npx karsa-sentinel auth save https://staging.example.com/login --out .sentinel/auth.json
```

### 3. Author or Import a Spec (Markdown, `.feature`, or `.csv`)

Save as `docs/specs/login.md` (both plain and bulleted Gherkin lines are supported):

```markdown
# User Authentication

Target URL: http://localhost:3000/login

## Scenario 1: Successful Login
Given user navigates to "http://localhost:3000/login"
When user enters "standard_user" into username
And user enters "secret_sauce" into password
And user clicks "Login"
Then user should be redirected to "/inventory"
```

### 4. Compile & Verify Against Live Browser

```bash
# Preview resolution & planned files without writing to disk
npx karsa-sentinel generate ./docs/specs/login.md --dry-run

# Generate live-verified Playwright-BDD suite (works with .md, .feature, or .csv!)
npx karsa-sentinel generate ./docs/specs/login.md --storage-state .sentinel/auth.json
```

### 5. Run Deterministically + Rich Reports (JSON, JUnit XML, HTML)

```bash
# Deterministic CI execution (repair is OFF by default)
npx karsa-sentinel run --report json,junit,html

# Opt-in diff-only self-healing suggestions (never mutates files)
npx karsa-sentinel run --repair=suggest

# Opt-in transactional self-healing (LOCATOR_DRIFT/AMBIGUOUS only, auto-rollbacks on failed re-run)
npx karsa-sentinel run --repair=apply
```

---

## Supported AI Providers

Structured `.md`, `.feature`, and `.csv` specs compile **without requiring an LLM** (`AI_PROVIDER=mock`). Configure an AI provider for freeform PRD extraction, bounded ambiguity tie-breaking, and live repair proposals:

| Provider | Env Variable | Default Fast / Strong Models |
| :--- | :--- | :--- |
| **OpenAI** | `OPENAI_API_KEY` | `gpt-4o-mini` / `gpt-4o` |
| **Google Gemini** | `GEMINI_API_KEY` | `gemini-2.5-flash` / `gemini-2.5-pro` |
| **Anthropic Claude** | `ANTHROPIC_API_KEY` | `claude-3-5-haiku-latest` / `claude-sonnet-4-20250514` |
| **Ollama (Local)** | `OLLAMA_BASE_URL` | `llama3.2` |
| **OpenAI-Compatible** | `OPENAI_BASE_URL` | `gpt-4o-mini` (OpenRouter, LiteLLM, Azure, vLLM) |
| **9Router** | `NINE_ROUTER_BASE_URL` | `gpt-4o-mini` |
| **Mock (Offline)** | `AI_PROVIDER=mock` | Deterministic offline provider (`$0`) |

> Explicit `AI_PROVIDER` always takes strict precedence over ambient env vars. Missing API keys fail fast with exit code `3` (never silently degrading to Mock).

---

## Programmatic TypeScript SDK

```ts
import { createSentinel, ExecutionAgent, defineSentinelConfig } from "karsa-sentinel";

const { orchestrator } = await createSentinel({
  config: defineSentinelConfig({
    mode: "enterprise",
    exploreMode: "live",
    repair: { mode: "off", maxAttempts: 2 },
  }),
});

const result = await orchestrator.run("./docs/specs/login.md", {
  targetUrl: "http://localhost:3000/login",
});

console.log("Verified steps:", result.traceIR?.metrics);

const runner = new ExecutionAgent();
const execution = await runner.executeAndReport(result.artifacts.featureFile, {
  repairMode: "suggest",
  reportFormats: ["json", "junit", "html"],
});
```

---

## Documentation

- [Quickstart Guide](docs/quickstart.md) — Greenfield & Existing-Repo Adoption walkthrough
- [Configuration Reference](docs/configuration.md) — `sentinel.config.json`/`ts`, env profiles & auth
- [CLI Reference](docs/cli-reference.md) — Every command, flag, `--json` output & exit codes (`0–4`)
- [AI Providers](docs/providers.md) — Setup, retries, Zod structured outputs & budget guardrails
- [Architecture](docs/architecture.md) — Execute-then-Compile, 8-Category Failure Taxonomy & Safe Healing
- [Migration Guide (`0.4.x → 1.0.0`)](docs/migration-v1.md) — Breaking changes & upgrade steps
- [Troubleshooting](docs/troubleshooting.md) — Common browser, auth & `bddgen` fixes
- [Changelog](CHANGELOG.md) | [Security Policy](SECURITY.md) | [Contributing](CONTRIBUTING.md)

---

## Development & Offline Verification

```bash
npm ci
npm run typecheck
npm run build
npm test          # Runs unit + integration + 100% offline Chromium E2E benchmark suite
npm run verify:docs
```

## License

MIT © [skeithnight](LICENSE)
