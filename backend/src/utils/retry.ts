export interface RetryErrorInfo {
  retryable: boolean;
  status?: number;
  retryAfterMs?: number;
  reason: string;
}

const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function extractStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const e = err as Record<string, unknown>;
  for (const key of ["status", "statusCode", "code"]) {
    const val = e[key];
    if (typeof val === "number" && val >= 100 && val < 600) return val;
  }
  const msg = typeof e.message === "string" ? e.message : "";
  const match = msg.match(/\b(429|500|502|503|504)\b/);
  if (match?.[1]) return Number(match[1]);
  return undefined;
}

function extractRetryAfterMs(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const e = err as Record<string, unknown>;
  const headers = e.headers as Record<string, unknown> | undefined;
  const retryAfterHeader = headers?.["retry-after"] ?? headers?.["Retry-After"];
  if (typeof retryAfterHeader === "string" || typeof retryAfterHeader === "number") {
    const secs = Number(retryAfterHeader);
    if (Number.isFinite(secs) && secs > 0) return secs * 1000;
  }
  const msg = typeof e.message === "string" ? e.message : "";
  const retryDelayMatch = msg.match(/retry(?:Delay| in)\s*[:=]?\s*"?(\d+(?:\.\d+)?)\s*s/i);
  if (retryDelayMatch?.[1]) {
    const secs = Number(retryDelayMatch[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs * 1000);
  }
  return undefined;
}

export function classifyRetryableError(err: unknown): RetryErrorInfo {
  const status = extractStatus(err);
  const retryAfterMs = extractRetryAfterMs(err);
  const message = err instanceof Error ? err.message : String(err);
  const code =
    err && typeof err === "object" && typeof (err as Record<string, unknown>).code === "string"
      ? ((err as Record<string, unknown>).code as string)
      : undefined;

  if (status === 429 || /RESOURCE_EXHAUSTED|rate[- ]?limit|quota/i.test(message)) {
    const isDailyQuotaExhausted =
      /PerDay|GenerateRequestsPerDay/i.test(message) ||
      (retryAfterMs !== undefined && retryAfterMs > 60_000);
    return {
      retryable: !isDailyQuotaExhausted,
      ...(status !== undefined ? { status } : {}),
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      reason: isDailyQuotaExhausted ? "daily_quota_exhausted" : "rate_limit",
    };
  }

  if (
    (status !== undefined && [500, 502, 503, 504].includes(status)) ||
    /UNAVAILABLE|DEADLINE_EXCEEDED|INTERNAL|overloaded/i.test(message)
  ) {
    return {
      retryable: true,
      ...(status !== undefined ? { status } : {}),
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      reason: "server_transient",
    };
  }

  if (
    (code && TRANSIENT_CODES.has(code)) ||
    /fetch failed|network|socket hang up|timed out|ECONNRESET|ETIMEDOUT/i.test(message)
  ) {
    return {
      retryable: true,
      ...(status !== undefined ? { status } : {}),
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      reason: "network_transient",
    };
  }

  return {
    retryable: false,
    ...(status !== undefined ? { status } : {}),
    reason: "non_retryable",
  };
}

export interface RetryOptions {
  label: string;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 1000;
  const maxDelayMs = options.maxDelayMs ?? 30_000;

  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const info = classifyRetryableError(err);
      if (!info.retryable || attempt === maxAttempts - 1) {
        throw err;
      }

      const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
      const jitterFactor = 0.75 + Math.random() * 0.5;
      const computedDelay = Math.round(expDelay * jitterFactor);
      const delayMs = Math.min(
        maxDelayMs,
        info.retryAfterMs !== undefined ? Math.max(info.retryAfterMs, computedDelay) : computedDelay
      );

      console.warn(
        `[retry] ${options.label} attempt ${attempt + 1}/${maxAttempts} failed (${info.reason}${
          info.status ? ` HTTP ${info.status}` : ""
        }); retrying in ${delayMs}ms`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) return;
      const item = items[current]!;
      results[current] = await worker(item, current);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}
