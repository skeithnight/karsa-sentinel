# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :---: |
| `1.x` | ✅ |
| `< 1.0.0` | ❌ |

## Built-In Security Controls (`v1.0.0`)

- **Zero Shell Interpolation:** Subprocesses (`bddgen`, Playwright) execute via `child_process.spawn(..., { shell: false })` with process-group teardown.
- **Injection-Safe Codegen:** Every generated TypeScript string literal is emitted via `JSON.stringify()`, comments strip embedded line breaks, and RegExp literals escape metacharacters.
- **Workspace Containment:** All file writes across codegen, `.sentinel/` memory, auth capture, and self-repair pass through `assertInsideWorkspace()` and `sanitizeId()`.
- **Secret Redaction:** `SentinelLogger` and HTTP error handlers scrub `Bearer` tokens, `sk-*` / `sk-ant-*` / `AIza*` / `ghp_*` / `npm_*` patterns, and configured secret environment values before printing.
- **Prompt Injection Defense:** Untrusted DOM snapshots, specs, and error logs are fenced in nonce-delimited blocks; AI-proposed repair selectors must pass `validateSelectorGrammar()` and live browser verification before any patch is suggested or applied.

## Reporting a Vulnerability

Please report security issues privately via GitHub Security Advisories on `https://github.com/skeithnight/karsa-sentinel/security/advisories` rather than opening a public issue.
