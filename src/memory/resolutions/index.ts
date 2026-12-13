import crypto from "node:crypto";
import path from "node:path";
import { z } from "zod";
import type { IMemoryStore } from "../../core/contracts/index.js";
import { FileMemoryStore } from "../store/index.js";

const ResolutionOverrideSchema = z.object({
  stepKey: z.string(),
  pageUrl: z.string(),
  stepText: z.string(),
  elementId: z.string(),
  selector: z.string(),
  decidedAt: z.string().datetime(),
});

export type ResolutionOverride = z.infer<typeof ResolutionOverrideSchema>;

/**
 * Persists Human-in-the-Loop (--interactive) disambiguation selections in `.sentinel/memory/resolutions/`
 * so subsequent CI runs remain 100% headless and deterministic.
 */
export class ResolutionMemory {
  private readonly store: IMemoryStore;
  private readonly namespace = "resolutions";

  constructor(baseDirOrStore?: string | IMemoryStore) {
    if (typeof baseDirOrStore === "string") {
      this.store = new FileMemoryStore(baseDirOrStore);
    } else if (baseDirOrStore) {
      this.store = baseDirOrStore;
    } else {
      this.store = new FileMemoryStore(path.join(process.cwd(), ".sentinel", "memory"));
    }
  }

  private keyFor(pageUrl: string, stepText: string): string {
    return crypto
      .createHash("sha256")
      .update(`${pageUrl.toLowerCase()}::${stepText.trim().toLowerCase()}`)
      .digest("hex")
      .slice(0, 20);
  }

  async saveChoice(pageUrl: string, stepText: string, elementId: string, selector: string): Promise<void> {
    const stepKey = this.keyFor(pageUrl, stepText);
    await this.store.write(this.namespace, stepKey, {
      stepKey,
      pageUrl,
      stepText,
      elementId,
      selector,
      decidedAt: new Date().toISOString(),
    });
  }

  async getChoice(pageUrl: string, stepText: string): Promise<ResolutionOverride | null> {
    return this.store.read(this.namespace, this.keyFor(pageUrl, stepText), ResolutionOverrideSchema);
  }
}
