import { faces, generationJobs, members, orders, users, videoCast, type Db } from '@insidejoke/db';
import { SHOP_SELFIE_DAYS } from '@insidejoke/shared';
import { and, eq, inArray, isNull, lt, notExists, or, sql } from 'drizzle-orm';
import { daysAgo } from './retention.ts';
import type { Storage } from './storage.ts';

/** How long a checkout nobody paid for is kept, with its email address. */
export const UNPAID_ORDER_DAYS = 7;

export type OrderSweepResult = { selfiesRemoved: number; unpaidOrdersDeleted: number };

/**
 * Deletes what the web shop no longer needs: each selfie of an order's group `SHOP_SELFIE_DAYS`
 * after the films were delivered or it was uploaded, whichever is later, or at once when the order
 * was refunded, and orders that were never paid. An order nobody finished loses its selfies too,
 * and one added late to make a film again gets its own full time. The films themselves stay.
 */
export async function sweepOrders(
  db: Db,
  storage: Storage,
  now = new Date(),
): Promise<OrderSweepResult> {
  const waitingJob = db
    .select({ id: generationJobs.id })
    .from(generationJobs)
    .innerJoin(videoCast, eq(videoCast.videoId, generationJobs.videoId))
    .where(
      and(
        eq(videoCast.memberId, members.id),
        inArray(generationJobs.status, ['queued', 'running']),
      ),
    );
  // `greatest` skips nulls: before delivery only the upload counts.
  const lastNeeded = sql`greatest(${orders.deliveredAt}, ${faces.consentedAt})`;
  const cutoff = daysAgo(now, SHOP_SELFIE_DAYS).toISOString();
  const expired = db
    .select({ id: faces.id })
    .from(faces)
    .innerJoin(members, eq(members.id, faces.memberId))
    .innerJoin(orders, eq(orders.groupId, members.groupId))
    .where(
      or(
        // Nothing is filmed for a refunded order any more, whatever is still queued.
        eq(orders.status, 'refunded'),
        and(sql`${lastNeeded} < ${cutoff}::timestamptz`, notExists(waitingJob)),
      ),
    );
  const revoked = await db
    .update(faces)
    .set({ revokedAt: now })
    .where(and(isNull(faces.revokedAt), inArray(faces.id, expired)))
    .returning({ key: faces.r2Key });
  const keys = [...new Set(revoked.map((f) => f.key))];
  const shared = keys.length > 0 ? await stillUsed(db, keys) : new Set<string>();
  const removable = keys.filter((key) => !shared.has(key));
  const removed = await Promise.allSettled(removable.map((key) => storage.remove(key)));
  // Once revoked nothing points to the file, so the orphan sweep deletes any that failed here.
  for (const r of removed) {
    if (r.status === 'rejected') console.error('removing a selfie failed', r.reason);
  }

  // Only an order with no payment on record; one that has one is a question for a person.
  const unpaid = await db
    .delete(orders)
    .where(
      and(
        eq(orders.status, 'pending'),
        isNull(orders.providerPaymentId),
        lt(orders.createdAt, daysAgo(now, UNPAID_ORDER_DAYS)),
      ),
    )
    .returning({ id: orders.id });
  return { selfiesRemoved: revoked.length, unpaidOrdersDeleted: unpaid.length };
}

/** Keys an app user's own selfie or another group still needs: one photo can serve several. */
async function stillUsed(db: Db, keys: string[]): Promise<Set<string>> {
  const own = await db
    .select({ key: users.selfieKey })
    .from(users)
    .where(inArray(users.selfieKey, keys));
  const elsewhere = await db
    .select({ key: faces.r2Key })
    .from(faces)
    .where(and(inArray(faces.r2Key, keys), isNull(faces.revokedAt)));
  return new Set([...own, ...elsewhere].flatMap((row) => row.key ?? []));
}
