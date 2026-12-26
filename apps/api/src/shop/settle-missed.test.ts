import { orders, type Db } from '@insidejoke/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { payPalEvents } from './test/events.ts';
import { openTestDb, testDbUrl, testShop, type TestShop } from './test/kit.ts';

const MINUTE = 60_000;

describe.skipIf(!testDbUrl)('payments nobody told us about', () => {
  let db: Db;
  let shop: TestShop;
  let pay: ReturnType<typeof payPalEvents>;
  let round: () => Promise<void>;
  beforeAll(async () => {
    db = await openTestDb('shop_missed');
  });
  beforeEach(async () => {
    await db.delete(orders);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    shop = testShop(db, { payments: 'paypal', schedule: (job) => void (round = job) });
    pay = payPalEvents(shop);
  });
  afterEach(() => vi.restoreAllMocks());

  const age = (id: string, minutes: number) =>
    db
      .update(orders)
      .set({ createdAt: new Date(Date.now() - minutes * MINUTE) })
      .where(eq(orders.id, id));

  it('gives a buyer who closed the page their order and its email, once', async () => {
    const { order, token } = await pay.approvedOrder();
    await age(order.id, 5);
    await round();
    await round();
    expect((await shop.rowOf(token)).status).toBe('paid');
    expect(shop.mails).toHaveLength(1);
    expect(shop.paypal.callsTo(/capture$/)).toHaveLength(1);
  });

  it('leaves a checkout alone while it is fresh, and once it is old', async () => {
    const fresh = await pay.approvedOrder();
    const old = await pay.approvedOrder();
    await age(old.order.id, 7 * 60);
    await round();
    for (const { token } of [fresh, old]) expect((await shop.rowOf(token)).status).toBe('pending');
  });

  it('takes nothing from a buyer who never approved', async () => {
    const { order, token } = await shop.openOrder();
    await age(order.id, 5);
    await round();
    expect((await shop.rowOf(token)).status).toBe('pending');
    expect(shop.paypal.callsTo(/capture$/)).toHaveLength(0);
  });

  it('gets past an order that can’t be settled', async () => {
    const broken = await pay.approvedOrder();
    shop.paypal.orders.get(broken.checkoutId)!.amount.currency_code = 'ILS';
    const good = await pay.approvedOrder();
    await age(broken.order.id, 5);
    await age(good.order.id, 5);
    await round();
    expect((await shop.rowOf(good.token)).status).toBe('paid');
  });

  it('never throws, or the rounds would stop', async () => {
    const { order } = await pay.approvedOrder();
    await age(order.id, 5);
    vi.spyOn(db, 'select').mockImplementationOnce(() => {
      throw new Error('database gone');
    });
    await expect(round()).resolves.toBeUndefined();
  });
});
