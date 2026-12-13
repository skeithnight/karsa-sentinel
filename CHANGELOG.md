# Changelog

All notable changes to **Karsa Sentinel** are documented in this file following [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [1.0.0] — 2026-12-13

### Added
- **Execute-then-Compile (`ScenarioDriver`, `--explore live`)**: Walks BDD scenarios live across multi-page transitions, modals, `<select>`, checkboxes, and container scopes using Playwright native `ariaSnapshot()` + DOM discovery, emitting route-grouped `VerifiedTraceIR` and multi-page Page Objects.
- **Multi-Format & Bilingual Document Ingestion**:
  - Updated `MarkdownRequirementParser` supporting both bulleted and un-bulleted `Given/When/Then` plus **Bahasa Indonesia** (`Diberikan / Ketika / Maka / Dan / Tetapi`).
  - New `GherkinFeatureParser` for existing `.feature` suites.
  - New `CsvRequirementParser` importing Excel / TestRail / Qase / TIMS spreadsheets.
  - Freeform PRD AI extractor fallback via `NormalizedDocumentSchema`.
- **Real Multi-LLM Provider Runtime**: Native Node 20 `fetch` adapters for **OpenAI**, **Google Gemini**, **Anthropic Claude**, **Ollama**, **OpenAI-Compatible** endpoints, and **9Router**, backed by `ResilientHttpClient` (timeouts, exponential backoff + jitter, `Retry-After`), Zod schema retry, fast/strong model tiering, and `TelemetryCollector` (`--max-cost-usd`).
- **Clause-Aware `ActionResolver` v2 & Structured `LocatorSpec` IR**: Enforces `effectiveClause` inheritance so `Then` assertions never mutate inputs; eliminates empty boolean attribute scoring; adds stop-word filtering, container scoping, bounded AI ambiguity tie-breaking, and persisted HITL `ResolutionMemory`.
- **Idempotent Multi-Page Codegen (`playwright-bdd` v9)**: Escaped `TsCodeBuilder`, constructor-initialized locators (fixes `TS2729`), automatic CJS vs ESM import specifier detection, `pages.generated.ts` registry + create-once user-owned `base.fixture.ts`, and globally deduplicated Cucumber step definitions.
- **Hardened `TestRunner` & 8-Category Failure Taxonomy**: Uses `spawn(..., { shell: false })` with process-group teardown, native Playwright JSON reporter parsing, ephemeral standalone config isolation, and an 8-category `FailureAnalyzer` strictly gating `safeToAutoRepair`.
- **Transactional Diff-First Self-Healing**: Opt-in `--repair=off|suggest|apply` (default `off`), `error-context.md` / ARIA snapshot inspection, workspace path-jail, line-scoped patching, automatic rollback on failed re-run, and `.sentinel/repairs/` diff logs.
- **Multi-Format Reporting**: Crash-free CLI summary, canonical Zod-validated `sentinel-report.json` (`1.0.0`), CI-native `sentinel-junit.xml`, and standalone zero-CDN `sentinel-report.html`.
- **First-Class CLI DX**: Non-destructive Greenfield/Adopt `init` (Chromium default), `doctor`, `auth save <url>`, `demo` (60-second built-in offline sandbox), `cache clear`, `--dry-run`, `--no-cache`, `--env <profile>`, `--ci`, `--json`, and standardized exit codes (`0–4`).
- **Offline Deterministic Test Harness & CI/CD**: Built-in `tests/fixtures/harness/server.ts`, PR CI workflow (`.github/workflows/ci.yml`), and verify-before-publish `.github/workflows/release.yml` with npm `--provenance`.

### Security
- Eliminated OS command injection in `TestRunner` (`spawn` with `shell: false`).
- Eliminated TypeScript/RegExp/Gherkin code injection across all code generators via `JSON.stringify` escaping and newline stripping.
- Added `assertInsideWorkspace()` path-traversal containment and `sanitizeId()` across memory, codegen, and repair writes.
- Added `SecretRedactor` to `SentinelLogger` and error outputs plus `PromptSanitizer` nonce-fencing and `validateSelectorGrammar()` for AI repair proposals.

### Breaking Changes (from `0.4.x`)
See [docs/migration-v1.md](docs/migration-v1.md) for full migration steps:
1. `karsa-sentinel run` self-repair now defaults to **`off`** (was `true`). Pass `--repair=suggest` or `--repair=apply`.
2. `karsa-sentinel init` is now non-destructive and skips existing files unless `--force` is passed.
3. Explicit `AI_PROVIDER` now strictly overrides ambient `NINE_ROUTER_*` vars; missing API keys fail fast (exit code `3`) instead of silently falling back to `MockAIProvider`.
4. Unresolved steps emit explicit `throw new Error('[SENTINEL:UNRESOLVED] ...')` (or `test.fixme()` under `--policy warn`) instead of Playwright's inverted `test.fail(true)`.
5. Enterprise mode stops dumping duplicate `generated/*.spec.ts` files and uses `pages.generated.ts` + `base.fixture.ts`.
6. `@playwright/test` and `playwright-bdd` moved to optional `peerDependencies`; `@cucumber/cucumber` removed; Node `>=20.0.0` enforced; SauceDemo showcase removed from `src/` & npm `dist/`.
7. Removed deprecated `PlaywrightGenerator.generatePlaywrightSpec()`, dead pass-through agent wrappers, and `IAIProvider.generateBDD()`.
