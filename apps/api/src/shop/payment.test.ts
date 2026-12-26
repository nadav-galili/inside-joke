import { groups, orders, users, type Db } from '@insidejoke/db';
import { SHOP_PRODUCTS, type OrderView } from '@insidejoke/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { payPalPayments } from './paypal.ts';
import { createSettle } from './settle.ts';
import { payPalEvents, SIGNED } from './test/events.ts';
import { TEST_PAYPAL } from './test/fake-paypal.ts';
import { openTestDb, PUBLIC_URL, testDbUrl, testShop, type TestShop } from './test/kit.ts';

describe.skipIf(!testDbUrl)('paying for an order', () => {
  let db: Db;
  let shop: TestShop;
  let pay: ReturnType<typeof payPalEvents>;
  let errors: { mock: { calls: unknown[][] }; mockRestore(): void };
  beforeAll(async () => {
    db = await openTestDb('shop_pay');
  });
  beforeEach(() => {
    shop = testShop(db, { payments: 'paypal' });
    pay = payPalEvents(shop);
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => errors.mockRestore());

  const groupsOf = (name: string) => db.select().from(groups).where(eq(groups.name, name));

  it('opens an order at the shop’s price with secrets of 24 random bytes', async () => {
    const { token, checkoutUrl, order } = await shop.openOrder({
      amountCents: 1,
      source: 'reddit',
    });
    expect(checkoutUrl).toContain('paypal.com');
    expect(order).toMatchObject({
      status: 'pending',
      amountCents: 1499,
      currency: 'USD',
      provider: 'paypal',
      email: 'buyer@example.com',
      source: 'reddit',
    });
    for (const secret of [token, order.watchToken]) expect(secret).toMatch(/^[\w-]{32}$/);
    const sent = JSON.parse(shop.paypal.callsTo(/orders$/)[0]!.body);
    expect(sent.payment_source.paypal.experience_context.cancel_url).toBe(
      `${PUBLIC_URL}/league?from=reddit`,
    );
  });

  it('charges a Hebrew order in shekels, and only shekels will do', async () => {
    const { token, order, checkoutId } = await pay.approvedOrder({ locale: 'he' });
    const cents = SHOP_PRODUCTS.league_awards.ilsAgorot;
    expect(order).toMatchObject({ amountCents: cents, currency: 'ILS' });
    expect(shop.paypal.orders.get(checkoutId)!.amount).toEqual({
      currency_code: 'ILS',
      value: (cents / 100).toFixed(2),
    });
    expect((await pay.back(token)).status).toBe(303);
    expect((await shop.rowOf(token)).status).toBe('paid');

    const other = await pay.approvedOrder({ locale: 'he' });
    shop.paypal.orders.get(other.checkoutId)!.amount.currency_code = 'USD';
    expect((await pay.back(other.token)).status).toBe(503);
    expect((await shop.rowOf(other.token)).status).toBe('pending');
  });

  it('refuses a bad body, and says so when PayPal is down without keeping the order', async () => {
    const bad = [
      { adult: false },
      { email: 'x' },
      { name: ' ' },
      { product: 'x' },
      { name: 'a\0' },
    ];
    for (const overrides of bad) {
      const res = await shop.call('POST', '/shop/api/orders', { ...shop.NEW_ORDER, ...overrides });
      expect([res.status, res.body]).toEqual([400, { error: 'invalid_body' }]);
    }
    shop.paypal.fail(/checkout\/orders/, 'before');
    const name = `Down ${crypto.randomUUID()}`;
    const res = await shop.call('POST', '/shop/api/orders', { ...shop.NEW_ORDER, name });
    expect([res.status, res.body]).toEqual([502, { error: 'payment_unavailable' }]);
    expect(await db.select().from(orders).where(eq(orders.name, name))).toHaveLength(0);
  });

  it('takes the money when the buyer comes back and gives them a group and an email', async () => {
    const { token, order, name, api } = await pay.approvedOrder();
    const res = await pay.back(token);
    expect([res.status, res.headers.get('location')]).toEqual([303, `/o/${token}`]);
    const paid = await shop.rowOf(token);
    expect(paid).toMatchObject({ status: 'paid', payerCountry: 'US', payerRegion: 'CA' });
    expect(paid.providerPaymentId).toMatch(/^CAP-/);
    const [user] = await db.select().from(users).where(eq(users.id, paid.userId!));
    expect(user!.clerkUserId).toBe(`web:${order.id}`);
    const [group] = await groupsOf(name);
    expect(group!.id).toBe(paid.groupId);
    const view = (await shop.call('GET', api)).body as OrderView;
    expect(view).toMatchObject({
      status: 'paid',
      test: false,
      inviteUrl: `${PUBLIC_URL}/join/${group!.inviteCode}`,
      watchUrl: null,
      films: [],
      members: [],
      canRefund: true,
    });
    expect(shop.mails).toHaveLength(1);
    const { to, text } = shop.mails[0]!;
    expect(to).toBe('buyer@example.com');
    expect(text).toContain(`${PUBLIC_URL}/o/${token}`);
    // The number on the receipt is the one PayPal shows both sides.
    const number = /IJ-[0-9A-F]{10}/.exec(text)![0];
    expect(shop.paypal.callsTo(/orders$/)[0]!.body).toContain(number);
    expect(text).toContain('$14.99');
    expect((await shop.call('GET', `/o/${token}`)).text).toContain(number);
  });

  it('writes in Hebrew for a Hebrew order, with the name on one line', async () => {
    const { token } = await pay.approvedOrder({ locale: 'he', name: 'דנה\nBcc: x' });
    await pay.back(token);
    expect(shop.mails[0]!.subject).toBe('ההזמנה שלכם ב-Inside Joke: דנה Bcc: x');
    expect(shop.mails[0]!.text).toContain('התשלום התקבל');
  });

  it('charges once however many returns and events arrive together', async () => {
    shop.paypal.state.captureDelayMs = 30;
    const { token, checkoutId, name, order } = await pay.approvedOrder();
    // Settlers that share a database but no memory, as two API processes do during a deploy.
    let paidElsewhere = 0;
    const others = Array.from({ length: 4 }, () =>
      createSettle({
        db,
        providers: { paypal: payPalPayments(TEST_PAYPAL, shop.paypal.send) },
        onPaid: () => void paidElsewhere++,
      }),
    );
    const [returns, events, settled] = await Promise.all([
      Promise.all([pay.back(token), pay.back(token), pay.back(token)]),
      Promise.all([pay.approved(checkoutId), pay.approved(checkoutId)]),
      Promise.all(others.map((settle) => settle(order.id))),
    ]);
    expect(returns.map((r) => r.status)).toEqual([303, 303, 303]);
    expect(events.map((r) => r.status)).toEqual([200, 200]);
    expect(settled).toEqual(['paid', 'paid', 'paid', 'paid']);
    expect((await pay.captured(checkoutId)).status).toBe(200);
    expect((await pay.back(token)).status).toBe(303);
    expect(shop.paypal.state.charges).toBe(1);
    expect(await groupsOf(name)).toHaveLength(1);
    expect(shop.mails.length + paidElsewhere).toBe(1);
  });

  it('settles by event alone when the buyer never comes back', async () => {
    const { token, checkoutId } = await pay.approvedOrder();
    expect((await pay.approved(checkoutId)).status).toBe(200);
    expect((await shop.rowOf(token)).status).toBe('paid');
  });

  it('finishes the order later when the money was taken but our write failed', async () => {
    const { token, checkoutId, order } = await pay.approvedOrder();
    // Makes the write fail after the capture.
    await db.insert(users).values({ clerkUserId: `web:${order.id}` });
    expect((await pay.back(token)).status).toBe(500);
    expect(await shop.rowOf(token)).toMatchObject({ status: 'pending', userId: null });
    expect((await pay.captured(checkoutId)).status).toBe(500);
    await db.delete(users).where(eq(users.clerkUserId, `web:${order.id}`));
    expect((await pay.captured(checkoutId)).status).toBe(200);
    expect((await shop.rowOf(token)).status).toBe('paid');
    expect(shop.paypal.state.charges).toBe(1);
  });

  it('believes PayPal, not a lost answer: a capture that timed out still counts', async () => {
    const { token } = await pay.approvedOrder();
    shop.paypal.fail(/capture$/, 'after');
    expect((await pay.back(token)).status).toBe(303);
    expect((await shop.rowOf(token)).status).toBe('paid');
    expect(shop.paypal.state.charges).toBe(1);
  });

  it('charges nothing while PayPal is down, and works on the next try', async () => {
    const { token, checkoutId } = await pay.approvedOrder();
    shop.paypal.fail(/checkout\/orders/, 'before');
    expect((await pay.back(token)).status).toBe(503);
    shop.paypal.fail(/checkout\/orders/, 'before');
    expect((await pay.approved(checkoutId)).status).toBe(503);
    expect(shop.paypal.state.charges).toBe(0);
    expect((await pay.back(token)).status).toBe(303);
    expect(shop.paypal.state.charges).toBe(1);
  });

  it.each(['DE', 'gb', undefined])('takes nothing from a payer in %s', async (country) => {
    const { token, order } = await shop.openOrder();
    shop.paypal.approve(order.providerOrderId!, country);
    expect((await pay.back(token)).status).toBe(403);
    expect((await pay.approved(order.providerOrderId!)).status).toBe(200);
    expect(shop.paypal.callsTo(/capture/)).toHaveLength(0);
    expect((await shop.rowOf(token)).status).toBe('pending');
  });

  it('is not paid when the buyer backs out or their card is refused', async () => {
    const { token } = await shop.openOrder();
    expect((await pay.back(token)).status).toBe(402);
    const declined = await pay.approvedOrder();
    shop.paypal.state.decline = true;
    expect((await pay.back(declined.token)).status).toBe(402);
    expect((await shop.rowOf(declined.token)).status).toBe('pending');
    const film = shop.film('champion', [crypto.randomUUID()]);
    const change = await shop.writeScripts(declined.api, [film]);
    expect([change.status, change.body]).toEqual([409, { error: 'not_paid' }]);
    for (const path of ['/film', '/refund', '/films/x/rewrite']) {
      const res = await shop.call('POST', declined.api + path);
      expect([res.status, res.body]).toEqual([409, { error: 'not_paid' }]);
    }
  });

  it('waits for a held payment until its event says the money is in', async () => {
    shop.paypal.state.captureStatus = 'PENDING';
    const { token, checkoutId, api } = await pay.approvedOrder();
    const res = await pay.back(token);
    expect([res.status, res.headers.get('location')]).toEqual([303, `/o/${token}`]);
    expect((await shop.call('GET', api)).body).toMatchObject({
      status: 'pending',
      inviteUrl: null,
    });
    // On record, so the worker's sweep of unpaid orders leaves it.
    expect((await shop.rowOf(token)).providerPaymentId).toMatch(/^CAP-/);
    expect(shop.mails).toHaveLength(0);
    // An event that outran PayPal's own records is asked for again.
    expect((await pay.captured(checkoutId)).status).toBe(503);
    shop.paypal.captureOf(checkoutId).status = 'COMPLETED';
    expect((await pay.captured(checkoutId)).status).toBe(200);
    expect((await shop.rowOf(token)).status).toBe('paid');
    expect(shop.paypal.state.charges).toBe(1);
  });

  it('does not delete an order whose payment is being held', async () => {
    shop.paypal.state.captureStatus = 'PENDING';
    const { token, api } = await pay.approvedOrder();
    await pay.back(token);
    const res = await shop.call('DELETE', api);
    expect([res.status, res.body]).toEqual([409, { error: 'payment_pending' }]);
    expect((await shop.rowOf(token)).email).toBe('buyer@example.com');
    // Nothing was paid here, so there is nothing to lose.
    const unpaid = await shop.openOrder();
    expect((await shop.call('DELETE', unpaid.api)).status).toBe(200);
  });

  it('honours only a payment of the order’s own price', async () => {
    shop.paypal.state.captureAmount = '1.00';
    const { token } = await pay.approvedOrder();
    expect((await pay.back(token)).status).toBe(503);
    expect((await shop.rowOf(token)).status).toBe('pending');
  });

  it('refuses events PayPal did not sign and ignores ones about something else', async () => {
    const { token, checkoutId } = await pay.approvedOrder();
    const forged = { ...SIGNED, 'paypal-transmission-sig': 'bad' };
    for (const headers of [forged, {}]) {
      const res = await pay.event('CHECKOUT.ORDER.APPROVED', { id: checkoutId }, headers);
      expect([res.status, res.body]).toEqual([401, { error: 'bad_signature' }]);
    }
    const garbage = await shop.app.request('/webhooks/paypal', { method: 'POST', body: '{' });
    expect(garbage.status).toBe(401);
    expect((await shop.rowOf(token)).status).toBe('pending');
    for (const [type, resource] of [
      ['CUSTOMER.DISPUTE.CREATED', { id: 'x' }],
      ['CHECKOUT.ORDER.APPROVED', { id: 'someone-elses' }],
      ['PAYMENT.CAPTURE.REFUNDED', { id: 'x' }],
      ['PAYMENT.CAPTURE.COMPLETED', null],
    ] as const) {
      expect((await pay.event(type, resource)).status).toBe(200);
    }
    shop.paypal.fail(/verify-webhook/, 'before', 500);
    expect((await pay.approved(checkoutId)).status).toBe(503);
  });

  it('keeps secrets out of the logs, whatever fails', async () => {
    const { token, order } = await pay.approvedOrder();
    await db.insert(users).values({ clerkUserId: `web:${order.id}` });
    await pay.back(token);
    shop.paypal.fail(/checkout\/orders/, 'before');
    await pay.back(token);
    const logged = errors.mock.calls
      .flat()
      .map((e) => (e instanceof Error ? e.stack : String(e)))
      .join('\n');
    expect(logged).toContain('duplicate key');
    expect(logged).toContain('unreachable');
    for (const secret of [token, order.watchToken, order.email!, order.name]) {
      expect(logged).not.toContain(secret);
    }
  });
});
