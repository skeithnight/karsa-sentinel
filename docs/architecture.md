# Architecture (`v1.0.0`)

Karsa Sentinel is built as a **3-Pass Deterministic-First Execute-then-Compile QA Compiler**:

1. **Pass 1 — Ingest (`src/documents/`)**: Parses Markdown (EN & Bahasa Indonesia), existing `.feature`, and manual QA `.csv` exports into a versioned `NormalizedDocument` and deterministic `Requirement`. Invokes AI extraction only when unstructured PRD prose lacks explicit scenarios.
2. **Pass 2 — Live Verification (`src/crawler/driver/`, `src/resolver/action/`)**:
   - In default `--explore live` mode, `ScenarioDriver` opens Playwright (with optional `storageState` / HTTP headers) and walks each scenario step-by-step.
   - At each step, `PageExplorer` captures Playwright's native `ariaSnapshot()` + visible interactive DOM (including same-origin iframes and card/row containers) and verifies locator uniqueness (`count === 1`).
   - `ActionResolver` v2 tracks `effectiveClause` (`Given`/`When`/`Then`) so assertions never mutate inputs, supports EN + Bahasa Indonesia semantics, handles container scoping (`"Add to cart" on "Backpack"`), and emits a route-grouped `VerifiedTraceIR`.
   - Use `--explore static` for read-only/production URLs where clicking is disallowed.
3. **Pass 3 — Pure Code Compilation (`src/generators/`)**:
   - Compiles `VerifiedTraceIR` via escaped `TsCodeBuilder` (`JSON.stringify`, `IdentifierAllocator`, automatic CJS vs ESM import detection).
   - Generates route-based Page Objects, idempotent `src/fixtures/pages.generated.ts` imported into user-owned `src/fixtures/base.fixture.ts`, and globally deduplicated `playwright-bdd` steps.
4. **Execution, 8-Category Failure Taxonomy & Safe Healing (`src/execution/`, `src/agents/execution/`)**:
   - Runs tests via `spawn(..., { shell: false })` capturing Playwright's native JSON reporter.
   - Classifies failures across 8 categories (`TEST_CODE_BUG`, `ENV_INFRA_ERROR`, `NETWORK_API_ERROR`, `FLAKY_TRANSIENT`, `LOCATOR_AMBIGUOUS`, `ACTIONABILITY_ERROR`, `APP_DEFECT_OR_ASSERTION`, `LOCATOR_DRIFT`).
   - Opt-in self-healing (`--repair=suggest|apply`) runs **only** on `LOCATOR_DRIFT` / `LOCATOR_AMBIGUOUS`, validates candidates live, applies line-scoped patches, and automatically rolls back on failed re-run.
