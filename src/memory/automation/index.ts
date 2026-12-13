import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { TestCaseSchema, type TestCase } from "../../core/schemas/index.js";
import type { IMemoryStore } from "../../core/contracts/index.js";
import { sanitizeId } from "../../core/security/index.js";
import { FileMemoryStore } from "../store/index.js";

const ArtifactRecordSchema = z.object({
  requirementId: z.string(),
  contentHash: z.string().default(""),
  mode: z.enum(["enterprise", "standalone"]).default("enterprise"),
  outputDir: z.string().default("generated"),
  featureFile: z.string(),
  specFile: z.string().optional(),
  pageObjectFiles: z.array(z.string()).default([]),
  stepFiles: z.array(z.string()).default([]),
  fixtureFile: z.string().optional(),
  testCases: z.array(TestCaseSchema).default([]),
  generatedAt: z.string().datetime(),
});

export type StoredArtifactRecord = z.infer<typeof ArtifactRecordSchema>;

export interface CacheValidityQuery {
  requirementId: string;
  contentHash: string;
  mode: "enterprise" | "standalone";
  outputDir: string;
}

/**
 * Impact & Lineage Automation Memory.
 * Validates cache hits against contentHash, generation mode, outputDir, AND actual file existence on disk.
 */
export class AutomationMemory {
  private readonly store: IMemoryStore;
  private readonly namespace = "automation";

  constructor(baseDirOrStore?: string | IMemoryStore) {
    if (typeof baseDirOrStore === "string") {
      this.store = new FileMemoryStore(baseDirOrStore);
    } else if (baseDirOrStore) {
      this.store = baseDirOrStore;
    } else {
      this.store = new FileMemoryStore(path.join(process.cwd(), ".sentinel", "memory"));
    }
  }

  async saveArtifactRecord(record: StoredArtifactRecord): Promise<void> {
    await this.store.write(this.namespace, sanitizeId(record.requirementId), record);
  }

  async getArtifactRecord(requirementId: string): Promise<StoredArtifactRecord | null> {
    return this.store.read(this.namespace, sanitizeId(requirementId), ArtifactRecordSchema);
  }

  async getValidCachedArtifact(query: CacheValidityQuery): Promise<StoredArtifactRecord | null> {
    const rec = await this.getArtifactRecord(query.requirementId);
    if (!rec) return null;
    if (rec.contentHash !== query.contentHash) return null;
    if (rec.mode !== query.mode) return null;
    if (path.resolve(rec.outputDir) !== path.resolve(query.outputDir)) return null;

    const filesToCheck = [
      rec.featureFile,
      rec.specFile,
      rec.fixtureFile,
      ...rec.pageObjectFiles,
      ...rec.stepFiles,
    ].filter((f): f is string => Boolean(f));

    if (filesToCheck.length === 0) return null;

    for (const file of filesToCheck) {
      try {
        await fs.access(file);
      } catch {
        return null;
      }
    }

    return rec;
  }

  // Backwards-compatible helpers
  async saveGeneratedTests(requirementId: string, testCases: TestCase[]): Promise<void> {
    const existing = await this.getArtifactRecord(requirementId);
    await this.saveArtifactRecord({
      requirementId,
      contentHash: existing?.contentHash || "",
      mode: existing?.mode || "enterprise",
      outputDir: existing?.outputDir || "generated",
      featureFile: existing?.featureFile || "",
      specFile: existing?.specFile,
      pageObjectFiles: existing?.pageObjectFiles || [],
      stepFiles: existing?.stepFiles || [],
      fixtureFile: existing?.fixtureFile,
      testCases,
      generatedAt: new Date().toISOString(),
    });
  }

  async getExistingTests(requirementId: string): Promise<TestCase[]> {
    const rec = await this.getArtifactRecord(requirementId);
    return rec?.testCases ?? [];
  }
}
