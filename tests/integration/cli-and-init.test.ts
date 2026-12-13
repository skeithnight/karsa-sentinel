import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { runInitCommand } from "../../src/cli/commands/init.js";
import { runDoctorCommand } from "../../src/cli/commands/doctor.js";
import { getPackageVersion } from "../../src/cli/version.js";

describe("CLI Integration: Non-Destructive Init, Doctor & Dynamic Version", () => {
  it("reads CLI version dynamically from package.json (1.0.0)", async () => {
    const pkg = JSON.parse(await fs.readFile(path.resolve("package.json"), "utf-8")) as { version: string };
    expect(getPackageVersion()).toBe(pkg.version);
  });

  it("Greenfield init creates Chromium-only config + sentinel.config.json; Adopt init NEVER clobbers existing files", async () => {
    const greenDir = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-green-"));
    const adoptDir = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-adopt-"));

    try {
      await fs.writeFile(path.join(greenDir, "package.json"), JSON.stringify({ name: "empty-app", scripts: {} }));
      const green = await runInitCommand({ cwd: greenDir, yes: true });
      expect(green.mode).toBe("greenfield");
      expect(green.created).toContain("playwright.config.ts");
      expect(green.created).toContain("sentinel.config.json");

      const pwContent = await fs.readFile(path.join(greenDir, "playwright.config.ts"), "utf-8");
      expect(pwContent).toContain("chromium");
      expect(pwContent).not.toContain("firefox");
      expect(pwContent).not.toContain("webkit");

      // Adopt mode: existing playwright.config.ts & custom npm test MUST be preserved!
      await fs.writeFile(path.join(adoptDir, "playwright.config.ts"), "// CUSTOM_USER_PLAYWRIGHT_CONFIG\n");
      await fs.writeFile(
        path.join(adoptDir, "package.json"),
        JSON.stringify({ name: "existing-app", scripts: { test: "vitest run" } })
      );

      const adopt = await runInitCommand({ cwd: adoptDir, yes: true });
      expect(adopt.mode).toBe("adopt");
      expect(adopt.skipped).toContain("playwright.config.ts");
      expect(await fs.readFile(path.join(adoptDir, "playwright.config.ts"), "utf-8")).toContain(
        "CUSTOM_USER_PLAYWRIGHT_CONFIG"
      );

      const pkgAfter = JSON.parse(await fs.readFile(path.join(adoptDir, "package.json"), "utf-8")) as {
        scripts: Record<string, string>;
      };
      expect(pkgAfter.scripts.test).toBe("vitest run");
      expect(pkgAfter.scripts["sentinel:generate"]).toBeDefined();
    } finally {
      await fs.rm(greenDir, { recursive: true, force: true });
      await fs.rm(adoptDir, { recursive: true, force: true });
    }
  });

  it("doctor runs preflight checks cleanly", async () => {
    const report = await runDoctorCommand({ cwd: process.cwd() });
    expect(report.checks.some((c) => c.name === "Node.js Runtime" && c.status === "pass")).toBe(true);
    const chromiumCheck = report.checks.find((c) => c.name === "Playwright Chromium");
    expect(chromiumCheck).toBeDefined();
    expect(["pass", "fail"]).toContain(chromiumCheck?.status);
    if (chromiumCheck?.status === "fail") {
      expect(chromiumCheck.fix).toContain("playwright install chromium");
    }
  });
});
