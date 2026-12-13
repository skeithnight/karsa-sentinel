import crypto from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { UIElementSchema, type UIElement } from "../../core/schemas/index.js";
import type { IMemoryStore } from "../../core/contracts/index.js";
import { FileMemoryStore } from "../store/index.js";

const PageSnapshotSchema = z.object({
  url: z.string(),
  canonicalKey: z.string(),
  authProfile: z.string().default("default"),
  domFingerprint: z.string(),
  elements: z.array(UIElementSchema),
  ariaSnapshot: z.string().optional(),
  capturedAt: z.string().datetime(),
});

export type PageSnapshot = z.infer<typeof PageSnapshotSchema>;

export function canonicalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const normalizedPath = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.origin.toLowerCase()}${normalizedPath}`;
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, "");
  }
}

export class ApplicationMemory {
  private readonly store: IMemoryStore;
  private readonly namespace = "application";
  private readonly defaultTtlMs: number;

  constructor(baseDirOrStore?: string | IMemoryStore, defaultTtlMs = 24 * 60 * 60 * 1000) {
    if (typeof baseDirOrStore === "string") {
      this.store = new FileMemoryStore(baseDirOrStore);
    } else if (baseDirOrStore) {
      this.store = baseDirOrStore;
    } else {
      this.store = new FileMemoryStore(path.join(process.cwd(), ".sentinel", "memory"));
    }
    this.defaultTtlMs = defaultTtlMs;
  }

  private keyFor(url: string, authProfile = "default"): string {
    const canonical = `${authProfile}::${canonicalizeUrl(url)}`;
    return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 20);
  }

  computeDomFingerprint(elements: UIElement[]): string {
    const summary = elements.map((e) => `${e.tag}:${e.ariaRole || e.role || ""}:${e.accessibleName || e.name || ""}:${e.locators[0]?.selector || ""}`);
    return crypto.createHash("sha256").update(summary.join("|")).digest("hex").slice(0, 16);
  }

  async saveElements(
    url: string,
    elements: UIElement[],
    options: { authProfile?: string; ariaSnapshot?: string; ttlMs?: number } = {}
  ): Promise<void> {
    const authProfile = options.authProfile || "default";
    const canonical = canonicalizeUrl(url);
    const snapshot: PageSnapshot = {
      url,
      canonicalKey: canonical,
      authProfile,
      domFingerprint: this.computeDomFingerprint(elements),
      elements,
      ariaSnapshot: options.ariaSnapshot,
      capturedAt: new Date().toISOString(),
    };
    await this.store.write(this.namespace, this.keyFor(url, authProfile), snapshot, options.ttlMs ?? this.defaultTtlMs);
  }

  async getSnapshot(url: string, authProfile = "default"): Promise<PageSnapshot | null> {
    return this.store.read(this.namespace, this.keyFor(url, authProfile), PageSnapshotSchema);
  }

  async getElements(url: string, authProfile = "default"): Promise<UIElement[]> {
    const snap = await this.getSnapshot(url, authProfile);
    return snap?.elements ?? [];
  }
}
