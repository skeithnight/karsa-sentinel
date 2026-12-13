# Contributing to Karsa Sentinel

## Development Setup

```bash
git clone https://github.com/skeithnight/karsa-sentinel.git
cd karsa-sentinel
npm ci
npx playwright install chromium
```

## Verification Gates (Required for All PRs)

```bash
npm run typecheck
npm run build
npm test            # Unit + Integration + 100% Offline Chromium E2E Benchmark
npm run verify:docs
```

## Guidelines

1. **Zero External Network Dependencies in Tests:** All integration and E2E tests must run against `tests/fixtures/harness/server.ts` (ephemeral `127.0.0.1:0` server).
2. **Never Mutate Repo CWD in Unit Tests:** Always use `fs.mkdtemp(path.join(os.tmpdir(), ...))` and `vi.stubEnv()` / `vi.unstubAllEnvs()`.
3. **Verify Generated Code Compiles:** Generator tests must run TypeScript diagnostics (`ts.transpileModule`) against adversarial inputs.
4. **Keep `dist/` Clean:** Never place demo/example test suites inside `src/`.
