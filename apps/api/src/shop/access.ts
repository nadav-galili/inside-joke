import type { Context, MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import { clientIp, createCounter, tooMany, type RateLimit } from '../limits.ts';
import { isLinkToken } from '../path-secrets.ts';
import type { Order } from './orders.ts';
import { sameSecret } from './secrets.ts';

/** The shop's own limits; the invite pages keep the ones in `limits.ts`. */
export type ShopRateLimits = {
  /** Shop pages, per IP. */
  page: RateLimit;
  /** Images and sample films, per IP: a phone plays one film in many small range requests. */
  asset: RateLimit;
  /** New orders, per IP: each one opens a checkout at the payment provider. */
  createOrder: RateLimit;
  /** One order or watch link, whoever opens it. An open order page asks every 4 seconds. */
  token: RateLimit;
  /** Links that don't exist, per IP, so secrets can't be guessed at speed. */
  unknownToken: RateLimit;
  /** Wrong codes for a pretend order, per IP. Past it the right one is refused too. */
  wrongTestCode: RateLimit;
  /** Payment events, per IP: each one costs a call to the provider to check. */
  webhook: RateLimit;
};

const TEN_MINUTES = 10 * 60_000;

export const DEFAULT_SHOP_RATE_LIMITS: ShopRateLimits = {
  page: { requests: 600, windowMs: TEN_MINUTES },
  asset: { requests: 3000, windowMs: TEN_MINUTES },
  createOrder: { requests: 10, windowMs: TEN_MINUTES },
  // Four tabs polling for the whole window, or one and plenty of clicking.
  token: { requests: 600, windowMs: TEN_MINUTES },
  unknownToken: { requests: 30, windowMs: TEN_MINUTES },
  wrongTestCode: { requests: 5, windowMs: TEN_MINUTES },
  webhook: { requests: 600, windowMs: TEN_MINUTES },
};

export type OrderVariables = { order: Order };

/**
 * Turns the secret in a link into its order, or answers 404. Many people share an IP (a party's
 * wifi, a phone network), so a real link is limited by itself and only wrong ones count against
 * the IP. Past that limit the IP gets no answer for any link it hasn't already opened.
 */
export function createLinkGuard(limits: Pick<ShopRateLimits, 'token' | 'unknownToken'>) {
  const perToken = createCounter(limits.token);
  const misses = createCounter(limits.unknownToken);
  const opened = createCounter(limits.token);

  return function linkGuard(
    param: string,
    find: (token: string) => Promise<Order | undefined>,
    notFound: (c: Context) => Response | Promise<Response>,
  ): MiddlewareHandler<{ Variables: OrderVariables }> {
    return async (c, next) => {
      const token = c.req.param(param) ?? '';
      const ip = clientIp(c);
      const pair = `${ip} ${token}`;
      const known = opened.seen(pair);
      const wait = known ? perToken.hit(token) : misses.spent(ip);
      if (wait !== null) return tooMany(c, wait);
      const order = isLinkToken(token) ? await find(token) : undefined;
      if (!order) {
        // A page left open on an order that was then deleted isn't guessing.
        if (!known) misses.hit(ip);
        return notFound(c);
      }
      if (!known) {
        const spent = perToken.hit(token);
        if (spent !== null) return tooMany(c, spent);
      }
      opened.hit(pair);
      c.set('order', order);
      await next();
    };
  };
}

/** Checks codes for a pretend order: `null` when right, the seconds to wait when out of tries. */
export function createTestCodeCheck(testCode: string | undefined, limit: RateLimit) {
  const wrong = createCounter(limit);
  return (c: Context, given: string): null | 'wrong' | number => {
    const ip = clientIp(c);
    const wait = wrong.spent(ip);
    if (wait !== null) return wait;
    if (testCode && sameSecret(given, testCode)) return null;
    wrong.hit(ip);
    return 'wrong';
  };
}

/** The request's JSON if it fits the schema, otherwise null. */
export async function readBody<T extends z.ZodTypeAny>(
  c: Context,
  schema: T,
): Promise<z.output<T> | null> {
  const text = await c.req.text();
  // Postgres can't store this character in text or JSON; nobody types it.
  if (/\\u0000/i.test(text)) return null;
  try {
    return (schema.safeParse(JSON.parse(text)).data as z.output<T> | undefined) ?? null;
  } catch {
    return null;
  }
}
