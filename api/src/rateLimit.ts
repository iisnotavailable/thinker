import path from "path";
import dotenv from "dotenv";
import type { NextFunction, Request, Response } from "express";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

export interface RateLimitOptions {
  /** Durata della finestra in millisecondi. */
  windowMs: number;
  /** Numero massimo di richieste consentite nella finestra. */
  max: number;
  /** Messaggio restituito nel JSON con stato 429. */
  message: string;
  /** Identificatore del client (in futuro: userId da Entra ID con fallback IP). */
  keyGenerator?: (req: Request) => string;
  /** Numero massimo di chiavi in memoria. */
  maxKeys?: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

function defaultKeyGenerator(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

function readPositiveInt(envVal: string | undefined, fallback: number): number {
  const parsed = Number(envVal);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function createRateLimiter(options: RateLimitOptions) {
  const {
    windowMs,
    max,
    message,
    keyGenerator = defaultKeyGenerator,
    maxKeys = 10_000,
  } = options;

  const buckets = new Map<string, Bucket>();

  const cleanup = () => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (now >= bucket.resetAt) {
        buckets.delete(key);
      }
    }
  };

  // .unref() impedisce al timer di tenere vivo il processo in chiusura
  const intervalMs = Math.max(windowMs, 30_000);
  setInterval(cleanup, intervalMs).unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = keyGenerator(req);
    let bucket = buckets.get(key);

    if (!bucket || now >= bucket.resetAt) {
      if (!bucket && buckets.size >= maxKeys) {
        cleanup();
        if (buckets.size >= maxKeys) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) {
            buckets.delete(oldestKey);
          }
        }
      }
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;

    const remaining = Math.max(0, max - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(remaining));
    res.setHeader("RateLimit-Reset", String(retryAfterSec));

    if (bucket.count > max) {
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: `${message} Riprova tra ${retryAfterSec}s.`,
        retryAfterSec,
      });
      return;
    }

    next();
  };
}

export const apiLimiter = createRateLimiter({
  windowMs: readPositiveInt(process.env.RATE_LIMIT_API_WINDOW_MS, 60_000),
  max: readPositiveInt(process.env.RATE_LIMIT_API_MAX, 120),
  message: "Troppe richieste API ravvicinate.",
});

export const executeLimiter = createRateLimiter({
  windowMs: readPositiveInt(process.env.RATE_LIMIT_RUNS_WINDOW_MS, 60_000),
  max: readPositiveInt(process.env.RATE_LIMIT_RUNS_MAX, 10),
  message: "Hai raggiunto il limite di esecuzioni al minuto.",
});

export const snippetCreateLimiter = createRateLimiter({
  windowMs: readPositiveInt(process.env.RATE_LIMIT_SNIPPETS_WINDOW_MS, 60_000),
  max: readPositiveInt(process.env.RATE_LIMIT_SNIPPETS_MAX, 5),
  message: "Hai raggiunto il limite di snippet creati al minuto.",
});
