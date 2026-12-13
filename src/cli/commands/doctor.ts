import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium } from "playwright";
import { loadSentinelConfig } from "../../core/config/index.js";
import { getAIProvider } from "../../providers/router/index.js";

export interface DoctorCheck {
  name: string;
  status: "pass" | "warn" | "fail";
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  ok: boolean;
  checks: DoctorCheck[];
}

export async function runDoctorCommand(options: { cwd?: string; configPath?: string; url?: string } = {}): Promise<DoctorReport> {
  const cwd = path.resolve(options.cwd || process.cwd());
  const checks: DoctorCheck[] = [];

  // 1. Node.js >= 20
  const major = Number.parseInt(process.versions.node.split(".")[0] || "0", 10);
  checks.push({
    name: "Node.js Runtime",
    status: major >= 20 ? "pass" : "fail",
    detail: `v${process.versions.node} (requires >=20.0.0)`,
    fix: major < 20 ? "Upgrade to Node.js 20 LTS or 22 LTS." : undefined,
  });

  // 2. Playwright Chromium binary
  try {
    const execPath = chromium.executablePath();
    await fs.access(execPath);
    checks.push({
      name: "Playwright Chromium",
      status: "pass",
      detail: `Installed at ${execPath}`,
    });
  } catch {
    checks.push({
      name: "Playwright Chromium",
      status: "fail",
      detail: "Chromium browser binary not found",
      fix: "Run: npx playwright install chromium",
    });
  }

  // 3. playwright-bdd availability (for enterprise BDD mode)
  try {
    const req = createRequire(path.join(cwd, "package.json"));
    const pkg = req("playwright-bdd/package.json") as { version?: string };
    checks.push({
      name: "playwright-bdd",
      status: "pass",
      detail: `v${pkg.version || "installed"}`,
    });
  } catch {
    checks.push({
      name: "playwright-bdd",
      status: "warn",
      detail: "Not installed in current workspace (required for enterprise BDD mode)",
      fix: "Run: npm install -D @playwright/test playwright-bdd",
    });
  }

  // 4. Configuration validation
  let baseUrl = options.url || process.env.BASE_URL;
  try {
    const cfg = await loadSentinelConfig({ cwd, configPath: options.configPath });
    baseUrl = baseUrl || cfg.baseUrl;
    checks.push({
      name: "Sentinel Config",
      status: "pass",
      detail: `Valid (mode=${cfg.mode}, explore=${cfg.exploreMode}, repair=${cfg.repair.mode})`,
    });
  } catch (err) {
    checks.push({
      name: "Sentinel Config",
      status: "fail",
      detail: (err as Error).message,
      fix: "Fix sentinel.config.json or run `karsa-sentinel init`.",
    });
  }

  // 5. AI Provider configuration
  try {
    const provider = getAIProvider();
    checks.push({
      name: "AI Provider",
      status: provider.name === "mock" ? "warn" : "pass",
      detail:
        provider.name === "mock"
          ? "Using offline mock provider (fine for structured specs & demo)"
          : `Configured: ${provider.name}`,
      fix:
        provider.name === "mock"
          ? "Set OPENAI_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY, or AI_PROVIDER=ollama for AI PRD extraction & tie-breaking."
          : undefined,
    });
  } catch (err) {
    checks.push({
      name: "AI Provider",
      status: "fail",
      detail: (err as Error).message,
      fix: "Configure the required API key in .env or set AI_PROVIDER=mock.",
    });
  }

  // 6. Optional target URL reachability
  if (baseUrl && /^https?:\/\//i.test(baseUrl)) {
    try {
      const res = await fetch(baseUrl, { method: "HEAD", signal: AbortSignal.timeout(4000) });
      checks.push({
        name: "Target BASE_URL",
        status: res.ok || res.status < 500 ? "pass" : "warn",
        detail: `${baseUrl} responded HTTP ${res.status}`,
      });
    } catch (err) {
      checks.push({
        name: "Target BASE_URL",
        status: "warn",
        detail: `${baseUrl} is not currently reachable (${(err as Error).message})`,
        fix: "Start your target app server before running live exploration.",
      });
    }
  }

  const ok = !checks.some((c) => c.status === "fail");
  return { ok, checks };
}
