# Troubleshooting

### Chromium Browser Binary Missing
Run `npx karsa-sentinel doctor`. If Chromium is missing, install it with:
```bash
npx playwright install chromium
```

### `AI_PROVIDER` Fails with Exit Code `3`
In `v1.0.0`, real providers never silently fall back to `MockAIProvider`. Either export the required key (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`) or run with `--provider mock` for structured specs.

### Authenticated / Post-Login Pages Cannot Be Explored
Capture your login session once via:
```bash
npx karsa-sentinel auth save https://your-app.com/login --out .sentinel/auth.json
npx karsa-sentinel generate ./spec.md --storage-state .sentinel/auth.json
```

### Unresolved Steps During `generate`
- Inspect the live app URL and ensure the target element is visible after prior steps execute (use `--explore live` for multi-page flows).
- To generate partial tests with explicit `test.fixme()` stubs instead of throwing hard errors, pass `--policy warn`.

### Stale Cache After Editing Specs or Deleting Generated Files
Run `npx karsa-sentinel generate <spec> --no-cache` or `npx karsa-sentinel cache clear`.
