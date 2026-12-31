import { NextFunction, Request, Response } from "express";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  message: string;
  keyPrefix?: string;
}

interface Bucket {
  timestamps: number[];
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();
  const { windowMs, max, message, keyPrefix = "rl" } = options;

  // Periodically prune idle buckets without preventing graceful process exit
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
      if (bucket.timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  }, Math.max(windowMs, 60_000));
  cleanupTimer.unref?.();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const cutoff = now - windowMs;
    // @ts-ignore
    const userId = typeof req.userId === "string" ? req.userId : undefined;
    const identity = userId ?? req.ip ?? req.socket.remoteAddress ?? "unknown";
    const key = `${keyPrefix}:${identity}`;

    const bucket = buckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    const remainingBefore = Math.max(0, max - bucket.timestamps.length);
    const oldest = bucket.timestamps[0];
    const resetSeconds = oldest ? Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)) : Math.ceil(windowMs / 1000);

    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Reset", String(resetSeconds));

    if (bucket.timestamps.length >= max) {
      res.setHeader("RateLimit-Remaining", "0");
      res.setHeader("Retry-After", String(resetSeconds));
      res.status(429).json({ message });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(key, bucket);
    res.setHeader("RateLimit-Remaining", String(Math.max(0, remainingBefore - 1)));
    next();
  };
}

export const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyPrefix: "auth",
  message: "Too many authentication attempts. Please try again in a few minutes.",
});

export const aiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 30,
  keyPrefix: "ai",
  message: "Too many AI requests. Please wait a moment and try again.",
});

export const apiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyPrefix: "api",
  message: "Too many requests. Please slow down.",
});
