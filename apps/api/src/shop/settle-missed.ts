import { orders, type Db } from '@insidejoke/db';
import * as Sentry from '@sentry/node';
import { and, eq, gt, isNotNull, lt, sql } from 'drizzle-orm';
import { loggable } from './secrets.ts';
import type { Settle } from './settle.ts';

/** The buyer's own return and the provider's event come first; this is for when neither did. */
const LEAVE_ALONE_MS = 2 * 60_000;
/** An approval can't be used much longer than this, and most checkouts are simply abandoned. */
const GIVE_UP_MS = 6 * 60 * 60_000;
const PER_ROUND = 100;

/**
 * Asks the provider about checkouts we never heard back on. Someone who paid and closed the page
 * would otherwise depend on one event arriving. Settling is safe to repeat. Never throws.
 */
export async function settleMissed(db: Db, settle: Settle, now = new Date()): Promise<void> {
  try {
    const waiting = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.status, 'pending'),
          isNotNull(orders.providerOrderId),
          lt(orders.createdAt, new Date(now.getTime() - LEAVE_ALONE_MS)),
          gt(orders.createdAt, new Date(now.getTime() - GIVE_UP_MS)),
        ),
      )
      // On a day with more than one round can ask about, each still gets its turn.
      .orderBy(sql`random()`)
      .limit(PER_ROUND);
    let failedInARow = 0;
    for (const { id } of waiting) {
      const outcome = await settle(id);
      if (outcome === 'paid') console.log(`order ${id} was paid without a return or an event`);
      // One order can be the trouble; several in a row mean the provider is down.
      failedInARow = outcome === 'unavailable' ? failedInARow + 1 : 0;
      if (failedInARow === 3) return;
    }
  } catch (e) {
    const safe = loggable(e);
    console.error('looking for missed payments failed', safe);
    Sentry.captureException(safe);
  }
}
