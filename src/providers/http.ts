import { ProviderError } from "../core/errors/index.js";
import { defaultRedactor } from "../core/security/index.js";

export interface HttpRequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
}

export interface HttpResponseData {
  status: number;
  headers: Headers;
  text: string;
  retries: number;
}

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 30000);
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.min(dateMs - Date.now(), 30000));
  }
  return null;
}

/**
 * Resilient fetch wrapper with AbortSignal timeouts, exponential backoff + jitter on 429/5xx,
 * Retry-After support, and strict fail-fast on 400/401/403/404 auth/client errors.
 */
export class ResilientHttpClient {
  private readonly defaultTimeoutMs: number;
  private readonly defaultMaxRetries: number;

  constructor(options: { timeoutMs?: number; maxRetries?: number } = {}) {
    this.defaultTimeoutMs = options.timeoutMs ?? 45000;
    this.defaultMaxRetries = options.maxRetries ?? 3;
  }

  async request(url: string, options: HttpRequestOptions = {}): Promise<HttpResponseData> {
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const maxRetries = options.maxRetries ?? this.defaultMaxRetries;
    const baseDelayMs = options.baseDelayMs ?? 400;

    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(url, {
          method: options.method ?? "POST",
          headers: options.headers,
          body: options.body,
          signal: AbortSignal.timeout(timeoutMs),
        });

        const text = await res.text();

        if (res.ok) {
          return { status: res.status, headers: res.headers, text, retries: attempt };
        }

        const safeBody = defaultRedactor.redact(text.slice(0, 400));

        if (!RETRYABLE_STATUS.has(res.status) || attempt === maxRetries) {
          throw new ProviderError(`HTTP ${res.status} from ${new URL(url).host}: ${safeBody}`, {
            status: res.status,
            retries: attempt,
          });
        }

        const retryAfter = parseRetryAfterMs(res.headers.get("retry-after"));
        const jitter = Math.floor(Math.random() * 150);
        const delay = retryAfter ?? Math.min(baseDelayMs * 2 ** attempt + jitter, 15000);
        await sleep(delay);
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        lastError = err;
        if (attempt === maxRetries) {
          const msg = defaultRedactor.redact((err as Error)?.message || String(err));
          throw new ProviderError(`Network/timeout failure calling ${new URL(url).host}: ${msg}`, { retries: attempt }, err);
        }
        const jitter = Math.floor(Math.random() * 150);
        await sleep(Math.min(baseDelayMs * 2 ** attempt + jitter, 15000));
      }
    }

    throw new ProviderError("Request failed after retries", { cause: String(lastError) });
  }
}
