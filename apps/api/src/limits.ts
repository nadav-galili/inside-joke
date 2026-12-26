import type { Context, MiddlewareHandler } from 'hono';

/** How many requests one caller may make in a window. */
export type RateLimit = { requests: number; windowMs: number };

export type RateLimits = {
  /** The invite and manage pages, per IP: anyone holding a link can reach them. */
  public: RateLimit;
  /** Signed-in routes, per user. */
  user: RateLimit;
};

export const DEFAULT_RATE_LIMITS: RateLimits = {
  // One wifi with 40 friends joining at a party: each loads the page, asks for an upload link, joins,
  // tries again once or twice and opens their manage link. That is about 300 requests.
  public: { requests: 600, windowMs: 10 * 60_000 },
  user: { requests: 120, windowMs: 60_000 },
};

/**
 * Railway's edge sets `X-Real-IP` to the caller's address. Callers without it share one bucket,
 * which only ever makes the limit stricter.
 */
export const clientIp = (c: Context) => c.req.header('x-real-ip') ?? 'unknown';

/** Counts hits per key in fixed windows. */
export type Counter = {
  /** Counts one more; the seconds to wait when that is over the limit, otherwise null. */
  hit(key: string): number | null;
  /** The seconds to wait if `key` has used its window up, without counting anything. */
  spent(key: string): number | null;
  /** Whether `key` was hit in the current window. */
  seen(key: string): boolean;
};

/**
 * A fixed-window counter kept in memory. The API runs as one replica, so this is the whole count;
 * a restart forgets it, which is fine for a limiter whose job is to stop floods, not to bill.
 */
export function createCounter(limit: RateLimit): Counter {
  const windows = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;
  const live = (key: string, now: number) => {
    const bucket = windows.get(key);
    return bucket && bucket.resetAt > now ? bucket : undefined;
  };
  const wait = (resetAt: number, now: number) => Math.ceil((resetAt - now) / 1000);
  return {
    hit(key) {
      const now = Date.now();
      if (now >= nextSweep) {
        nextSweep = now + limit.windowMs;
        for (const [k, { resetAt }] of windows) if (resetAt <= now) windows.delete(k);
      }
      let bucket = live(key, now);
      if (!bucket) {
        bucket = { count: 0, resetAt: now + limit.windowMs };
        windows.set(key, bucket);
      }
      bucket.count += 1;
      return bucket.count > limit.requests ? wait(bucket.resetAt, now) : null;
    },
    spent(key) {
      const now = Date.now();
      const bucket = live(key, now);
      return bucket && bucket.count >= limit.requests ? wait(bucket.resetAt, now) : null;
    },
    seen: (key) => live(key, Date.now()) !== undefined,
  };
}

export function tooMany(c: Context, retryAfterSeconds: number) {
  c.header('Retry-After', String(retryAfterSeconds));
  return c.json({ error: 'rate_limited' }, 429);
}

export function rateLimit(limit: RateLimit, keyOf: (c: Context) => string): MiddlewareHandler {
  const counter = createCounter(limit);
  return async (c, next) => {
    const wait = counter.hit(keyOf(c));
    if (wait !== null) return tooMany(c, wait);
    await next();
  };
}
