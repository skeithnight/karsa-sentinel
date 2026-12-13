import { describe, it, expect, vi, afterEach } from "vitest";
import { logger } from "../../src/index.js";

describe("SentinelLogger (Redacted & Safe)", () => {
  afterEach(() => {
    logger.configure({ debug: false, silent: false, useStderr: false });
    vi.restoreAllMocks();
  });

  it("suppresses debug output when disabled and redacts secrets when enabled", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    logger.setDebug(false);
    logger.debug("TEST", "should not print");
    expect(spy).not.toHaveBeenCalled();

    logger.setDebug(true);
    logger.debug("AUTH", "Authorization: Bearer secret_token_1234567890", { apiKey: "sk-proj-1234567890abcdef12345" });
    expect(spy).toHaveBeenCalledTimes(2);
    const combined = spy.mock.calls.map((c) => String(c[0])).join("\n");
    expect(combined).toContain("[DEBUG:AUTH]");
    expect(combined).not.toContain("secret_token_1234567890");
    expect(combined).not.toContain("sk-proj-1234567890abcdef12345");
    expect(combined).toContain("[REDACTED");
  });

  it("routes logs to stderr in --json mode", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    logger.setUseStderr(true);
    logger.info("hello json stderr");
    expect(errSpy).toHaveBeenCalledWith("hello json stderr");
    expect(logSpy).not.toHaveBeenCalled();
  });
});
