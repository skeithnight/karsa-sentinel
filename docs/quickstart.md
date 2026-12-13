# Quickstart Guide

## Option A: 60-Second Zero-Config Demo (Recommended First Step)

No API key, no target app setup required:

```bash
npx karsa-sentinel demo
```

## Option B: Greenfield Project

```bash
mkdir my-qa-suite && cd my-qa-suite
npm init -y
npm install -D karsa-sentinel @playwright/test playwright-bdd
npx playwright install chromium
npx karsa-sentinel init --yes
npx karsa-sentinel doctor
```

Generate & run your first suite:

```bash
npx karsa-sentinel generate ./docs/specs/login.md --url http://localhost:3000/login
npx karsa-sentinel run --report json,junit,html
```

## Option C: Adopting Into an Existing Playwright Repository

```bash
npx karsa-sentinel init --yes
```

Sentinel detects your existing `playwright.config.ts` and preserves it untouched (plus keeps your `npm test` script intact). Add Sentinel scripts (`npm run sentinel:generate`, `npm run sentinel:run`) and merge `defineBddConfig` when you are ready for Enterprise BDD mode, or use `--mode standalone` immediately!
