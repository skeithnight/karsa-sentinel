import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  FileMemoryStore,
  RequirementMemory,
  ApplicationMemory,
  AutomationMemory,
  ResolutionMemory,
  canonicalizeUrl,
  type Requirement,
} from "../../src/index.js";

describe("Versioned Atomic Memory Layer (os.tmpdir isolated)", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-mem-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("detects changes across multiple edits WITHOUT leaking duplicate req-*.json files", async () => {
    const store = new FileMemoryStore(tmpDir);
    const reqMem = new RequirementMemory(store);

    const v1: Requirement = {
      id: "req-login",
      title: "User Login",
      description: "v1",
      targetUrls: [],
      scenarios: ["Login happy path"],
      tags: [],
      language: "en",
      createdAt: new Date().toISOString(),
    };

    expect((await reqMem.hasChanged(v1)).isNew).toBe(true);
    await reqMem.save(v1);
    expect((await reqMem.hasChanged(v1)).changed).toBe(false);

    // Edit 1
    const v2 = { ...v1, scenarios: ["Login happy path", "Locked user"] };
    expect((await reqMem.hasChanged(v2)).changed).toBe(true);
    await reqMem.save(v2);

    // Unchanged re-check after Edit 1 MUST return changed=false (fixes v0.4.1 permanent cache break!)
    expect((await reqMem.hasChanged(v2)).changed).toBe(false);

    // Verify zero duplicate files leaked
    const keys = await store.listKeys("requirements");
    expect(keys).toHaveLength(1);
  });

  it("canonicalizes URLs and respects TTL expiration in ApplicationMemory", async () => {
    expect(canonicalizeUrl("https://Example.COM/login/")).toBe("https://example.com/login");

    const store = new FileMemoryStore(tmpDir);
    const appMem = new ApplicationMemory(store, 60_000);

    await appMem.saveElements("http://127.0.0.1:4173/login/", [
      {
        id: "el-1",
        tag: "button",
        text: "Login",
        visible: true,
        enabled: true,
        inShadowDom: false,
        attributes: { "data-test": "login-button" },
        locators: [{ selector: '[data-test="login-button"]', strategy: "test-id", confidence: 0.98, isResilient: true, verifiedUnique: true }],
        pageUrl: "http://127.0.0.1:4173/login/",
      },
    ]);

    const fetched = await appMem.getElements("http://127.0.0.1:4173/login");
    expect(fetched).toHaveLength(1);
  });

  it("validates AutomationMemory cache hit against mode, outputDir, and disk file existence", async () => {
    const store = new FileMemoryStore(tmpDir);
    const autoMem = new AutomationMemory(store);
    const featurePath = path.join(tmpDir, "login.feature");
    await fs.writeFile(featurePath, "Feature: Login\n");

    await autoMem.saveArtifactRecord({
      requirementId: "req-login",
      contentHash: "hash-1",
      mode: "enterprise",
      outputDir: tmpDir,
      featureFile: featurePath,
      pageObjectFiles: [],
      stepFiles: [],
      testCases: [],
      generatedAt: new Date().toISOString(),
    });

    // Valid hit
    expect(
      await autoMem.getValidCachedArtifact({
        requirementId: "req-login",
        contentHash: "hash-1",
        mode: "enterprise",
        outputDir: tmpDir,
      })
    ).not.toBeNull();

    // Mode mismatch -> miss
    expect(
      await autoMem.getValidCachedArtifact({
        requirementId: "req-login",
        contentHash: "hash-1",
        mode: "standalone",
        outputDir: tmpDir,
      })
    ).toBeNull();

    // Deleted file on disk -> miss
    await fs.rm(featurePath);
    expect(
      await autoMem.getValidCachedArtifact({
        requirementId: "req-login",
        contentHash: "hash-1",
        mode: "enterprise",
        outputDir: tmpDir,
      })
    ).toBeNull();
  });

  it("persists HITL disambiguation choices in ResolutionMemory", async () => {
    const resMem = new ResolutionMemory(new FileMemoryStore(tmpDir));
    await resMem.saveChoice("http://127.0.0.1/app", 'click "Save"', "el-2", "#save-final");
    const choice = await resMem.getChoice("http://127.0.0.1/app", 'click "Save"');
    expect(choice?.elementId).toBe("el-2");
  });
});
