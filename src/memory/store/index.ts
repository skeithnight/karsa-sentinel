import { promises as fs } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { z } from "zod";
import type { IMemoryStore } from "../../core/contracts/index.js";
import { createMemoryEnvelopeSchema, SENTINEL_SCHEMA_VERSION } from "../../core/schemas/index.js";
import { assertInsideWorkspace, sanitizeId } from "../../core/security/index.js";
import { logger } from "../../core/logger/index.js";

/**
 * Versioned, Zod-validated, atomic-write file store inside `.sentinel/`.
 * Guards every path with `assertInsideWorkspace` and `sanitizeId` against path traversal.
 */
export class FileMemoryStore implements IMemoryStore {
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(rootDir || path.join(process.cwd(), ".sentinel", "memory"));
  }

  private resolveKeyPath(namespace: string, key: string): string {
    const safeNs = sanitizeId(namespace);
    const safeKey = sanitizeId(key, 96);
    const nsDir = assertInsideWorkspace(this.rootDir, path.join(this.rootDir, safeNs));
    return assertInsideWorkspace(nsDir, path.join(nsDir, `${safeKey}.json`));
  }

  async read<T>(namespace: string, key: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T | null> {
    const filePath = this.resolveKeyPath(namespace, key);
    try {
      const raw = await fs.readFile(filePath, "utf-8");
      const json = JSON.parse(raw);
      const envelopeSchema = createMemoryEnvelopeSchema(schema);
      const parsed = envelopeSchema.safeParse(json);

      if (!parsed.success) {
        logger.debug(
          "MEMORY:SCHEMA_MISMATCH",
          `Ignoring incompatible memory record ${path.basename(filePath)} (auto-rebuilding on next write)`
        );
        return null;
      }

      const { updatedAt, ttlMs, data } = parsed.data;
      if (ttlMs !== undefined) {
        const ageMs = Date.now() - Date.parse(updatedAt);
        if (Number.isFinite(ageMs) && ageMs > ttlMs) {
          logger.debug("MEMORY:EXPIRED", `Memory record ${path.basename(filePath)} exceeded TTL (${ttlMs}ms)`);
          return null;
        }
      }

      return data as T;
    } catch {
      return null;
    }
  }

  async write<T>(namespace: string, key: string, data: T, ttlMs?: number): Promise<void> {
    const filePath = this.resolveKeyPath(namespace, key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });

    const envelope = {
      schemaVersion: SENTINEL_SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      ...(ttlMs !== undefined ? { ttlMs } : {}),
      data,
    };

    const tmpPath = `${filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(envelope, null, 2), "utf-8");
    await fs.rename(tmpPath, filePath);
  }

  async listKeys(namespace: string): Promise<string[]> {
    const safeNs = sanitizeId(namespace);
    const nsDir = assertInsideWorkspace(this.rootDir, path.join(this.rootDir, safeNs));
    try {
      const files = await fs.readdir(nsDir);
      return files.filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
    } catch {
      return [];
    }
  }

  async delete(namespace: string, key: string): Promise<void> {
    const filePath = this.resolveKeyPath(namespace, key);
    await fs.rm(filePath, { force: true });
  }

  async clear(namespace?: string): Promise<void> {
    if (namespace) {
      const safeNs = sanitizeId(namespace);
      const nsDir = assertInsideWorkspace(this.rootDir, path.join(this.rootDir, safeNs));
      await fs.rm(nsDir, { recursive: true, force: true });
      return;
    }
    await fs.rm(this.rootDir, { recursive: true, force: true });
  }
}
