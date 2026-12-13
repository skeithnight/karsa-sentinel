import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import { defineSentinelConfig, loadSentinelConfig, ConfigError } from "../../src/index.js";

describe("Sentinel Configuration Loader", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("loads defaults and enforces strict precedence: overrides > env > profile > file > defaults", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-cfg-"));
    try {
      const cfgData = defineSentinelConfig({
        mode: "standalone",
        baseUrl: "https://dev.example.com",
        environments: {
          staging: {
            baseUrl: "https://staging.example.com",
            storageState: ".sentinel/staging-auth.json",
            timeoutMs: 45000,
          },
        },
      });
      await fs.writeFile(path.join(tmp, "sentinel.config.json"), JSON.stringify(cfgData, null, 2));

      vi.stubEnv("PLAYWRIGHT_HEADLESS", "false");
      vi.stubEnv("PLAYWRIGHT_TIMEOUT", "25000");

      const cfg = await loadSentinelConfig({
        cwd: tmp,
        envProfile: "staging",
        overrides: { mode: "enterprise" },
      });

      expect(cfg.mode).toBe("enterprise");
      expect(cfg.baseUrl).toBe("https://staging.example.com");
      expect(cfg.browser.storageState).toBe(".sentinel/staging-auth.json");
      expect(cfg.browser.headless).toBe(false);
      expect(cfg.browser.timeoutMs).toBe(45000);
      expect(cfg.repair.mode).toBe("off");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("throws ConfigError when requested env profile does not exist", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-cfg-err-"));
    try {
      await expect(loadSentinelConfig({ cwd: tmp, envProfile: "nonexistent" })).rejects.toThrow(ConfigError);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
