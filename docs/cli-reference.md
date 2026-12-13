# CLI Reference (`karsa-sentinel` v1.0.0)

## Global Flags

| Flag | Description |
| :--- | :--- |
| `-d, --debug` | Verbose debug output (secrets automatically redacted) |
| `--ci` | Non-interactive CI mode |
| `--json` | Emit machine-readable JSON to `stdout` (routes logs to `stderr`) |
| `--config <path>` | Explicit `sentinel.config.json` / `.ts` path |
| `--env <profile>` | Select named environment profile |
| `-V, --version` | Print package version dynamically from `package.json` |

## Commands

- `karsa-sentinel init [--url <url>] [--test-id-attr <attr>] [--yes] [--force] [--dry-run]`
- `karsa-sentinel doctor [--url <url>]`
- `karsa-sentinel auth save <loginUrl> [--out .sentinel/auth.json] [--headless]`
- `karsa-sentinel demo`
- `karsa-sentinel generate <docPath> [-u|--url] [-o|--output] [-m|--mode enterprise|standalone] [--explore live|static] [-p|--provider] [--model] [--storage-state] [--header k:v] [--skip-crawl] [--force|--no-cache] [--dry-run|--plan] [--policy strict|warn]`
- `karsa-sentinel run [testPath]` *(alias: `test`)* `[--mode auto|bdd|standalone] [--repair off|suggest|apply] [--no-repair] [--max-attempts <n>] [-u|--url] [--storage-state] [--workers <n>] [--retries <n>] [--project <name>] [--grep <regex>] [--shard <x/y>] [--headed] [--timeout <ms>] [--report json,junit,html] [--report-dir <dir>]`
- `karsa-sentinel cache clear [namespace]`

## Standard Exit Codes

| Exit Code | Meaning |
| :-: | :--- |
| `0` | Success / All tests passed |
| `1` | Test execution failure or strict unresolved step failure |
| `2` | CLI usage, config, parse, or security boundary error |
| `3` | AI provider authentication, network, budget, or schema error |
| `4` | Self-repair attempted (`--repair=apply`) but failed to heal |
