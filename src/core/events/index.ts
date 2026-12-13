import { EventEmitter } from "node:events";

export interface SentinelEventMap {
  "stage:start": { stage: string; detail?: string };
  "stage:end": { stage: string; durationMs: number; detail?: string };
  "crawl:discovered": { url: string; elementCount: number; mode: "live" | "static" };
  "step:resolved": { step: string; status: "resolved" | "ambiguous" | "unresolved"; confidence: number };
  "step:executed": { step: string; url: string; passed: boolean; locator?: string };
  "codegen:emitted": { files: string[]; dryRun: boolean };
  "repair:proposed": { file: string; before: string; after: string; validated: boolean };
  "repair:applied": { file: string; diff: string };
  "repair:rolled_back": { file: string; reason: string };
  "telemetry:call": {
    provider: string;
    model: string;
    task: string;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
    estimatedCostUsd: number;
    ok: boolean;
  };
  "warn": { category: string; message: string };
  "error": { category: string; message: string };
}

export type SentinelEventName = keyof SentinelEventMap;

export class SentinelEventBus {
  private emitter = new EventEmitter();

  on<K extends SentinelEventName>(event: K, listener: (payload: SentinelEventMap[K]) => void): () => void {
    this.emitter.on(event, listener);
    return () => this.emitter.off(event, listener);
  }

  once<K extends SentinelEventName>(event: K, listener: (payload: SentinelEventMap[K]) => void): void {
    this.emitter.once(event, listener);
  }

  emit<K extends SentinelEventName>(event: K, payload: SentinelEventMap[K]): void {
    this.emitter.emit(event, payload);
  }

  removeAllListeners(): void {
    this.emitter.removeAllListeners();
  }
}
