import crypto from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { RequirementSchema, type Requirement } from "../../core/schemas/index.js";
import type { IMemoryStore } from "../../core/contracts/index.js";
import { sanitizeId } from "../../core/security/index.js";
import { logger } from "../../core/logger/index.js";
import { FileMemoryStore } from "../store/index.js";

const StoredRequirementSchema = RequirementSchema.extend({
  fingerprint: z.string(),
  updatedAt: z.string().datetime(),
});

export type StoredRequirement = z.infer<typeof StoredRequirementSchema>;

export interface RequirementChangeResult {
  changed: boolean;
  isNew: boolean;
  previous?: StoredRequirement;
  currentFingerprint: string;
}

/**
 * Deterministic slug-keyed Requirement Memory.
 * Overwrites the canonical record for a requirement instead of leaking duplicate `req-${Date.now()}.json` files.
 */
export class RequirementMemory {
  private readonly store: IMemoryStore;
  private readonly namespace = "requirements";

  constructor(baseDirOrStore?: string | IMemoryStore) {
    if (typeof baseDirOrStore === "string") {
      this.store = new FileMemoryStore(baseDirOrStore);
    } else if (baseDirOrStore) {
      this.store = baseDirOrStore;
    } else {
      this.store = new FileMemoryStore(path.join(process.cwd(), ".sentinel", "memory"));
    }
  }

  computeFingerprint(req: Requirement): string {
    const content = JSON.stringify({
      title: req.title.trim(),
      description: req.description.trim(),
      targetUrl: req.targetUrl || "",
      scenarios: req.scenarios.map((s) => s.trim()),
    });
    return crypto.createHash("sha256").update(content).digest("hex").slice(0, 16);
  }

  private keyFor(req: Requirement): string {
    return sanitizeId(req.id || req.sourcePath || req.title);
  }

  async hasChanged(req: Requirement): Promise<RequirementChangeResult> {
    const currentFingerprint = this.computeFingerprint(req);
    const key = this.keyFor(req);
    let existing = await this.store.read(this.namespace, key, StoredRequirementSchema);

    if (!existing) {
      existing = await this.findByTitle(req.title);
    }

    if (!existing) {
      logger.debug("MEMORY:REQ_NEW", `Requirement "${req.title}" is new (fingerprint: ${currentFingerprint})`);
      return { changed: true, isNew: true, currentFingerprint };
    }

    const changed = existing.fingerprint !== currentFingerprint;
    logger.debug(
      changed ? "MEMORY:REQ_CHANGED" : "MEMORY:REQ_UNCHANGED",
      `Requirement "${req.title}" ${changed ? "changed" : "unchanged"} (${existing.fingerprint} -> ${currentFingerprint})`
    );
    return { changed, isNew: false, previous: existing, currentFingerprint };
  }

  async save(req: Requirement): Promise<void> {
    const stored: StoredRequirement = {
      ...req,
      fingerprint: this.computeFingerprint(req),
      updatedAt: new Date().toISOString(),
    };
    await this.store.write(this.namespace, this.keyFor(req), stored);
  }

  async load(id: string): Promise<StoredRequirement | null> {
    return this.store.read(this.namespace, sanitizeId(id), StoredRequirementSchema);
  }

  async findByTitle(title: string): Promise<StoredRequirement | null> {
    const normalized = title.toLowerCase().trim();
    const keys = await this.store.listKeys(this.namespace);
    let newest: StoredRequirement | null = null;
    for (const k of keys) {
      const rec = await this.store.read(this.namespace, k, StoredRequirementSchema);
      if (rec && rec.title.toLowerCase().trim() === normalized) {
        if (!newest || rec.updatedAt > newest.updatedAt) {
          newest = rec;
        }
      }
    }
    return newest;
  }

  async listAll(): Promise<StoredRequirement[]> {
    const keys = await this.store.listKeys(this.namespace);
    const results: StoredRequirement[] = [];
    for (const k of keys) {
      const rec = await this.store.read(this.namespace, k, StoredRequirementSchema);
      if (rec) results.push(rec);
    }
    return results;
  }
}
