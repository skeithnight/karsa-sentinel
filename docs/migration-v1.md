# Migration Guide (`0.4.x → 1.0.0`)

`v1.0.0` turns Karsa Sentinel from a single-page prototype into a production-safe, contract-stable compiler. Review the breaking changes below when upgrading from `0.4.x`:

1. **Self-Repair is Now Opt-In (`--repair=off` by default)**
   - *0.4.x:* `karsa-sentinel run` mutated source files automatically by default.
   - *1.0.0:* Pass `--repair=suggest` (print unified diff only) or `--repair=apply` (transactional patch + auto-rollback).
2. **Non-Destructive `init`**
   - *0.4.x:* Overwrote `playwright.config.ts`, `base.page.ts`, and `package.json` `scripts.test`.
   - *1.0.0:* Preserves existing files automatically. Pass `--force` to overwrite intentionally.
3. **Strict AI Provider Precedence & Fail-Fast**
   - *0.4.x:* Ambient `NINE_ROUTER_*` vars overrode `AI_PROVIDER`, and errors silently degraded to `MockAIProvider`.
   - *1.0.0:* Explicit `AI_PROVIDER` always wins; missing keys/outages fail with exit code `3`. Set `AI_PROVIDER=mock` explicitly for offline runs.
4. **Enterprise Fixtures Split (`pages.generated.ts` + `base.fixture.ts`)**
   - *0.4.x:* Every `generate` overwrote `src/fixtures/base.fixture.ts`, erasing prior features.
   - *1.0.0:* Re-run `karsa-sentinel init --force` (or update `base.fixture.ts` to spread `generatedPageFixtures` from `./pages.generated`).
5. **Unresolved Step Semantics**
   - *0.4.x:* Emitted `test.fail(true)` in standalone specs (causing broken tests to report green in Playwright!).
   - *1.0.0:* Emits explicit `throw new Error('[SENTINEL:UNRESOLVED] ...')` under `--policy strict` or `test.fixme()` under `--policy warn`.
6. **Peer Dependencies & Node Engine**
   - Requires Node `>=20.0.0`. Install `@playwright/test` and `playwright-bdd` as devDependencies in your test repo (`npm i -D @playwright/test playwright-bdd`).
7. **Cache & SDK Cleanup**
   - `.sentinel/` now uses versioned envelope `schemaVersion: 1` (old 0.4.x cache files are safely ignored and rebuilt; run `karsa-sentinel cache clear` if desired).
   - Removed deprecated `PlaywrightGenerator.generatePlaywrightSpec()`, dead wrapper agents, and `IAIProvider.generateBDD()`.
