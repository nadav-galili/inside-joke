import { shopCounts, type Db } from '@insidejoke/db';
import { createOrderSchema, type ShopProductId } from '@insidejoke/shared';
import { sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { loggable } from './secrets.ts';

/** What is counted. Pretend payments have events of their own, so they never look like sales. */
export type ShopEvent =
  | 'view:home'
  | `view:${ShopProductId}`
  | `checkout:${ShopProductId}`
  | `paid:${ShopProductId}`
  | `test_checkout:${ShopProductId}`
  | `test_paid:${ShopProductId}`;

/** Crawlers, link previews in chat apps, scripts and monitors. Cubot makes phones. */
const BOT =
  /(?<!cu)bot\b|crawl|spider|slurp|externalhit|facebookcatalog|whatsapp\/|preview|headless|lighthouse|monitor|curl|wget|python|okhttp|axios|node|go-http|java\//i;

export const isBot = (userAgent: string | undefined) => !userAgent || BOT.test(userAgent);

/** The `?from=` of a link, if it looks like one of ours. */
export const sourceOf = (from: string | undefined): string | undefined =>
  createOrderSchema.shape.source.parse(from);

/** More link names than anyone posts in a day; past it someone is making them up. */
const MAX_SOURCES_PER_DAY = 300;

/** Adds one to today's count. Never throws: a page or a payment matters more than its count. */
export function createShopCounter(db: Db) {
  let seen = { day: '', sources: new Set<string>() };

  return async (event: ShopEvent, source: string | null | undefined): Promise<void> => {
    const day = new Date().toISOString().slice(0, 10);
    if (seen.day !== day) seen = { day, sources: new Set() };
    let name = source ?? '';
    if (seen.sources.size >= MAX_SOURCES_PER_DAY && !seen.sources.has(name)) name = 'other';
    seen.sources.add(name);
    try {
      await db
        .insert(shopCounts)
        .values({ day, event, source: name, n: 1 })
        .onConflictDoUpdate({
          target: [shopCounts.day, shopCounts.event, shopCounts.source],
          set: { n: sql`${shopCounts.n} + 1` },
        });
    } catch (e) {
      console.error('shop count failed', loggable(e));
    }
  };
}
export type CountShopEvent = ReturnType<typeof createShopCounter>;

/** A person opening a page, as far as the request tells: not a bot, a HEAD check or a prefetch. */
export const isVisit = (c: Context) =>
  c.req.method === 'GET' &&
  !isBot(c.req.header('user-agent')) &&
  !/prefetch/i.test(c.req.header('sec-purpose') ?? c.req.header('purpose') ?? '');
