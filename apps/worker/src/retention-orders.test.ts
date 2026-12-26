import { faces, generationJobs, orders, users, videoCast } from '@insidejoke/db';
import { SHOP_SELFIE_DAYS } from '@insidejoke/shared';
import { eq, inArray } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { sweepOrders, UNPAID_ORDER_DAYS } from './retention-orders.ts';
import type { Storage } from './storage.ts';
import { testDb, testDbUrl } from './test/fixtures.ts';
import { seedOrder } from './test/orders.ts';

const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 3600_000);

describe.skipIf(!testDbUrl)('sweepOrders', () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  beforeAll(async () => {
    db = await testDb();
  });

  async function sweep(remove: Storage['remove'] = async () => {}) {
    const removed: string[] = [];
    const result = await sweepOrders(db, {
      readUrl: async (key) => key,
      uploadFile: async () => {},
      remove: async (key) => {
        removed.push(key);
        await remove(key);
      },
      list: async function* () {},
    });
    return { removed, result };
  }
  const EXPIRED = SHOP_SELFIE_DAYS + 1;
  /** An order changed as given, its selfies uploaded long ago or `uploaded` days ago. */
  async function orderWith(change: Partial<typeof orders.$inferInsert>, uploaded = 90) {
    const { order, film, cast } = await seedOrder(db);
    await db.update(orders).set(change).where(eq(orders.id, order.id));
    for (const m of cast) await uploadedAt(m.id, uploaded);
    return { id: order.id, film, cast, keys: cast.map((m) => `faces/${m.id}.jpg`) };
  }
  const uploadedAt = (memberId: string, days: number) =>
    db
      .update(faces)
      .set({ consentedAt: daysAgo(days) })
      .where(eq(faces.memberId, memberId));
  const active = async (cast: { id: string }[]) =>
    (
      await db
        .select()
        .from(faces)
        .where(
          inArray(
            faces.memberId,
            cast.map((m) => m.id),
          ),
        )
    ).filter((f) => !f.revokedAt).length;

  it('deletes selfies a month after delivery, and at once after a refund', async () => {
    const old = await orderWith({ deliveredAt: daysAgo(EXPIRED) });
    const recent = await orderWith({ deliveredAt: daysAgo(SHOP_SELFIE_DAYS - 1) });
    const filming = await orderWith({ deliveredAt: null }, 3);
    const refunded = await orderWith({ status: 'refunded' }, 0);
    const { removed } = await sweep();
    expect(removed).toEqual(expect.arrayContaining([...old.keys, ...refunded.keys]));
    for (const key of [...recent.keys, ...filming.keys]) expect(removed).not.toContain(key);
    expect(await active(old.cast)).toBe(0);
    expect(await active(refunded.cast)).toBe(0);
    expect(await active(recent.cast)).toBe(2);
    expect(await active(filming.cast)).toBe(2);
    expect((await sweep()).removed).toEqual([]);
  });

  it('counts from the upload when an order was never delivered', async () => {
    const abandoned = await orderWith({ deliveredAt: null }, EXPIRED);
    const recent = await orderWith({ deliveredAt: null }, SHOP_SELFIE_DAYS - 1);
    await sweep();
    expect(await active(abandoned.cast)).toBe(0);
    expect(await active(recent.cast)).toBe(2);
  });

  it('gives a selfie added after delivery its own full time', async () => {
    const order = await orderWith({ deliveredAt: daysAgo(EXPIRED) });
    await uploadedAt(order.cast[0]!.id, 2);
    expect((await sweep()).removed).toEqual([order.keys[1]]);
  });

  it('keeps the selfies a waiting job needs, however old, but not for a refunded order', async () => {
    const queued = await orderWith({ deliveredAt: daysAgo(EXPIRED) });
    const running = await orderWith({ deliveredAt: null }, EXPIRED);
    const done = await orderWith({ deliveredAt: daysAgo(EXPIRED) });
    const refunded = await orderWith({ status: 'refunded' });
    const orderJobs = [
      [queued, 'queued'],
      [running, 'running'],
      [done, 'done'],
      [refunded, 'queued'],
    ] as const;
    for (const [order, status] of orderJobs) {
      await db.insert(generationJobs).values({ videoId: order.film.id, step: 'video', status });
    }
    // Only the cast is needed: the second friend is in no film being made.
    await db.delete(videoCast).where(eq(videoCast.memberId, queued.cast[1]!.id));
    await sweep();
    expect(await active([queued.cast[0]!])).toBe(1);
    expect(await active([queued.cast[1]!])).toBe(0);
    expect(await active(running.cast)).toBe(2);
    expect(await active(done.cast)).toBe(0);
    expect(await active(refunded.cast)).toBe(0);

    await db
      .update(generationJobs)
      .set({ status: 'done' })
      .where(eq(generationJobs.videoId, running.film.id));
    await sweep();
    expect(await active(running.cast)).toBe(0);
  });

  it("keeps the file of an app user's own selfie, and goes on when a removal fails", async () => {
    const old = await orderWith({ deliveredAt: daysAgo(EXPIRED) });
    await db.insert(users).values({ clerkUserId: crypto.randomUUID(), selfieKey: old.keys[0]! });
    const { removed, result } = await sweep(async () => {
      throw new Error('R2 is down');
    });
    expect(removed).toEqual([old.keys[1]]);
    expect(result.selfiesRemoved).toBe(2);
    expect(await active(old.cast)).toBe(0);
  });

  it('forgets a checkout nobody paid for after a week, and never a paid order', async () => {
    const createdAt = daysAgo(UNPAID_ORDER_DAYS + 1);
    const abandoned = await orderWith({ status: 'pending', createdAt });
    const open = await orderWith({ status: 'pending', createdAt: daysAgo(1) });
    const odd = await orderWith({ status: 'pending', createdAt, providerPaymentId: abandoned.id });
    const paid = await orderWith({ createdAt });
    await sweep();
    const ids = [abandoned.id, open.id, odd.id, paid.id];
    const left = await db.select({ id: orders.id }).from(orders).where(inArray(orders.id, ids));
    expect(left.map((o) => o.id).sort()).toEqual([open.id, odd.id, paid.id].sort());
  });
});
