import { orders, shopCounts, videos, type Db } from '@insidejoke/db';
import { SHOP_PRODUCT_IDS } from '@insidejoke/shared';
import { asc, eq, sql, type SQL } from 'drizzle-orm';

const tally = (where: SQL) => sql<number>`count(*) filter (where ${where})::int`;

/**
 * How the shop is doing, in numbers only: no names, emails or links. `test` orders used the
 * pretend payment page and stay apart from `live` ones.
 */
export async function shopStats(db: Db) {
  const [totals, films, bySource, counts] = await Promise.all([
    db
      .select({
        provider: orders.provider,
        product: orders.product,
        currency: orders.currency,
        // A refunded order was paid once; `refunded` says how many of these went back.
        paid: tally(sql`${orders.paidAt} is not null`),
        refunded: tally(sql`${orders.status} = 'refunded'`),
        delivered: tally(sql`${orders.deliveredAt} is not null`),
        keptCents: sql<number>`coalesce(sum(${orders.amountCents}) filter (where ${orders.status} = 'paid'), 0)::int`,
      })
      .from(orders)
      .groupBy(orders.provider, orders.product, orders.currency),
    db
      .select({
        provider: orders.provider,
        product: orders.product,
        // Counts what is still on record: a buyer who deletes an order takes its films along.
        delivered: tally(sql`${videos.readyAt} is not null`),
        watchable: tally(sql`${videos.status} = 'ready'`),
      })
      .from(videos)
      .innerJoin(orders, eq(orders.id, videos.orderId))
      .groupBy(orders.provider, orders.product),
    db
      .select({
        provider: orders.provider,
        source: sql<string>`coalesce(${orders.source}, '')`,
        paid: tally(sql`${orders.paidAt} is not null`),
      })
      .from(orders)
      .groupBy(orders.provider, orders.source),
    db
      .select()
      .from(shopCounts)
      .orderBy(asc(shopCounts.day), asc(shopCounts.event), asc(shopCounts.source)),
  ]);

  const sumOf = (prefix: string, source?: string) =>
    counts
      .filter((r) => r.event.startsWith(prefix) && (source === undefined || r.source === source))
      .reduce((sum, r) => sum + r.n, 0);

  const side = (provider: 'paypal' | 'test', checkoutEvent: string) => {
    const mine = totals.filter((t) => t.provider === provider);
    const mineFilms = films.filter((f) => f.provider === provider);
    const sum = (key: 'paid' | 'refunded' | 'delivered', rows = mine) =>
      rows.reduce((n, row) => n + row[key], 0);
    // Dollars and shekels are never added up: a total each, in hundredths.
    const revenue: Record<string, number> = {};
    for (const { currency, keptCents } of mine) {
      revenue[currency] = (revenue[currency] ?? 0) + keptCents;
    }
    return {
      checkouts: sumOf(checkoutEvent),
      paidOrders: sum('paid'),
      refunds: sum('refunded'),
      ordersDelivered: sum('delivered'),
      filmsDelivered: mineFilms.reduce((n, row) => n + row.delivered, 0),
      filmsWatchable: mineFilms.reduce((n, row) => n + row.watchable, 0),
      revenueCents: revenue,
      products: SHOP_PRODUCT_IDS.map((product) => {
        const rows = mine.filter((t) => t.product === product);
        return {
          product,
          paidOrders: sum('paid', rows),
          refunds: sum('refunded', rows),
          ordersDelivered: sum('delivered', rows),
        };
      }),
    };
  };

  const sources = [...new Set([...counts, ...bySource].map((r) => r.source))].sort();
  return {
    visits: sumOf('view:'),
    live: side('paypal', 'checkout:'),
    test: side('test', 'test_checkout:'),
    sources: sources.map((source) => ({
      source,
      visits: sumOf('view:', source),
      checkouts: sumOf('checkout:', source),
      paidOrders: bySource
        .filter((r) => r.provider === 'paypal' && r.source === source)
        .reduce((n, r) => n + r.paid, 0),
    })),
    days: counts,
  };
}
