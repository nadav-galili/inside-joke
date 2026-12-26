import { generationJobs, groups, videos, type Db } from '@insidejoke/db';
import type { OrderView } from '@insidejoke/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { payPalPayments } from './paypal.ts';
import { payPalEvents } from './test/events.ts';
import { TEST_PAYPAL } from './test/fake-paypal.ts';
import { openTestDb, PUBLIC_URL, testDbUrl, testShop, type TestShop } from './test/kit.ts';

describe.skipIf(!testDbUrl)('refunds', () => {
  let db: Db;
  let shop: TestShop;
  let pay: ReturnType<typeof payPalEvents>;
  beforeAll(async () => {
    db = await openTestDb('shop_refund');
  });
  beforeEach(() => {
    shop = testShop(db, { payments: 'paypal' });
    pay = payPalEvents(shop);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  /** A paid order with one friend's selfie in it and a script waiting. */
  async function startedOrder() {
    const paid = await shop.paidOrder();
    const dani = await shop.join(paid.api, 'Dani');
    await shop.writeScripts(paid.api, [shop.film('champion', [dani.id])]);
    const [film] = await db.select().from(videos).where(eq(videos.orderId, paid.order.id));
    return { ...paid, dani, film: film! };
  }

  it('gives the money back once and takes everything away', async () => {
    const { api, token, order, dani } = await startedOrder();
    expect(shop.objects.has(dani.key)).toBe(true);
    const invite = ((await shop.call('GET', api)).body as OrderView).inviteUrl!;
    const results = await Promise.all([1, 2, 3].map(() => shop.call('POST', `${api}/refund`)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(shop.paypal.state.refunds).toBe(1);
    expect(results.find((r) => r.status === 200)!.body).toMatchObject({
      status: 'refunded',
      films: [],
      members: [],
      inviteUrl: null,
      canRefund: false,
    });
    expect(shop.objects.has(dani.key)).toBe(false);
    expect((await shop.call('GET', invite.replace(PUBLIC_URL, ''))).status).toBe(404);
    expect(await shop.rowOf(token)).toMatchObject({ status: 'refunded', groupId: null });
    // PayPal's own event about it changes nothing.
    const { refundedAt } = await shop.rowOf(token);
    expect((await pay.refunded(order.providerPaymentId!)).status).toBe(200);
    expect((await shop.rowOf(token)).refundedAt).toEqual(refundedAt);
    const change = await shop.writeScripts(api, [shop.film('champion', [dani.id])]);
    expect(change.body).toEqual({ error: 'not_paid' });
    expect((await pay.back(token)).headers.get('location')).toBe(`/o/${token}`);
  });

  it('refuses once filming started and allows it after a failure', async () => {
    const { api, film } = await startedOrder();
    for (const status of ['paid', 'generating', 'ready'] as const) {
      await shop.setFilm(film.id, { status });
      const res = await shop.call('POST', `${api}/refund`);
      expect([res.status, res.body]).toEqual([409, { error: 'not_refundable' }]);
      expect((await shop.call('GET', api)).body.canRefund).toBe(false);
    }
    await shop.setFilm(film.id, { status: 'failed' });
    expect((await shop.call('POST', `${api}/refund`)).status).toBe(200);
  });

  describe('when a friend takes a film or their face away', () => {
    const refund = async (api: string) => {
      const { canRefund } = (await shop.call('GET', api)).body as OrderView;
      const res = await shop.call('POST', `${api}/refund`);
      expect(canRefund).toBe(res.status === 200);
      return res.status;
    };
    /** A film whose takes have been sent to the worker. */
    async function filming() {
      const started = await startedOrder();
      await shop.scriptsWritten(started.order.id);
      expect((await shop.call('POST', `${started.api}/film`)).status).toBe(200);
      await shop.setFilm(started.film.id, { status: 'generating' });
      return started;
    }
    const fail = async (filmId: string) => {
      const job = eq(generationJobs.videoId, filmId);
      await db.update(generationJobs).set({ status: 'failed', updatedAt: new Date() }).where(job);
      await shop.setFilm(filmId, { status: 'failed' });
    };

    it('leaves the refund to the owner when the film is removed mid-filming', async () => {
      const { api, dani, film } = await filming();
      await shop.call('POST', `${dani.manage}/videos/${film.id}/remove`);
      expect((await shop.call('GET', api)).body.films[0].status).toBe('deleted');
      expect(await refund(api)).toBe(409);
      // Nor does starting it over open it.
      const ziv = await shop.join(api, 'Ziv');
      await shop.writeScripts(api, [shop.film('champion', [ziv.id])]);
      expect(await refund(api)).toBe(409);
    });

    it('leaves it to the owner when a face removed mid-filming made the film fail', async () => {
      const { api, dani, film } = await filming();
      await shop.call('POST', `${dani.manage}/remove`);
      await fail(film.id);
      expect(await refund(api)).toBe(409);
    });

    it('refunds a film that failed by itself, started over or not', async () => {
      const once = await filming();
      await fail(once.film.id);
      // Removed only after it had failed: not why there is no film.
      await shop.call('POST', `${once.dani.manage}/remove`);
      expect(await refund(once.api)).toBe(200);
      const again = await filming();
      await fail(again.film.id);
      await shop.writeScripts(again.api, [shop.film('champion', [again.dani.id])]);
      expect(await refund(again.api)).toBe(200);
    });

    it('refunds a script removed before anything was filmed', async () => {
      const { api, dani, film, order } = await startedOrder();
      await shop.scriptsWritten(order.id);
      await shop.call('POST', `${dani.manage}/videos/${film.id}/remove`);
      expect(await refund(api)).toBe(200);
    });
  });

  it('is the owner’s call once any film was ready, whatever happened to it since', async () => {
    const { api, film, dani, order } = await startedOrder();
    const refused = async () => {
      expect((await shop.call('GET', api)).body.canRefund).toBe(false);
      const res = await shop.call('POST', `${api}/refund`);
      expect([res.status, res.body]).toEqual([409, { error: 'not_refundable' }]);
    };
    await shop.deliver(film.id);
    await shop.call('POST', `${dani.manage}/videos/${film.id}/remove`);
    expect((await shop.call('GET', api)).body.films[0].status).toBe('deleted');
    await refused();
    // Started over and failed: still delivered once.
    await shop.writeScripts(api, [shop.film('champion', [dani.id]), shop.film('loser', [dani.id])]);
    for (const f of (await shop.call('GET', api)).body.films as { id: string }[]) {
      await shop.setFilm(f.id, { status: 'failed' });
    }
    await refused();
    expect(shop.paypal.state.refunds).toBe(0);
    // The owner still can, at PayPal.
    shop.paypal.captureOf(order.providerOrderId!).status = 'REFUNDED';
    await pay.refunded(order.providerPaymentId!);
    expect((await shop.call('GET', api)).body.status).toBe('refunded');
  });

  it('keeps the order when PayPal does not answer; its event settles a lost answer', async () => {
    const { api, token, order } = await startedOrder();
    shop.paypal.fail(/refund$/, 'before');
    const res = await shop.call('POST', `${api}/refund`);
    expect([res.status, res.body]).toEqual([502, { error: 'payment_unavailable' }]);
    shop.paypal.fail(/refund$/, 'after');
    expect((await shop.call('POST', `${api}/refund`)).status).toBe(502);
    expect((await shop.rowOf(token)).status).toBe('paid');
    expect((await pay.refunded(order.providerPaymentId!)).status).toBe(200);
    expect((await shop.rowOf(token)).status).toBe('refunded');
    expect(shop.paypal.state.refunds).toBe(1);
  });

  it('never both refunds and films when the two are pressed together', async () => {
    const { api, dani, order } = await startedOrder();
    await shop.scriptsWritten(order.id);
    const [refund, filming] = await Promise.all([
      shop.call('POST', `${api}/refund`),
      shop.call('POST', `${api}/film`),
    ]);
    expect([refund.status, filming.status].sort()).toEqual([200, 409]);
    expect(shop.paypal.state.refunds).toBe(refund.status === 200 ? 1 : 0);
    expect(shop.objects.has(dani.key)).toBe(refund.status !== 200);
  });

  it('takes finished films away when the owner refunds at PayPal, not for a part of it', async () => {
    const { api, order, film, dani } = await startedOrder();
    const key = await shop.deliver(film.id);
    const capture = shop.paypal.captureOf(order.providerOrderId!);
    capture.status = 'PARTIALLY_REFUNDED';
    expect((await pay.refunded(capture.id)).status).toBe(200);
    expect((await shop.call('GET', api)).body.status).toBe('paid');
    capture.status = 'REFUNDED';
    expect((await pay.refunded(capture.id)).status).toBe(200);
    expect((await shop.call('GET', api)).body).toMatchObject({ status: 'refunded', films: [] });
    expect(shop.objects.has(key) || shop.objects.has(dani.key)).toBe(false);
    expect((await shop.call('GET', `/w/${order.watchToken}`)).status).toBe(404);
  });

  it('counts a reversal as the end of the order whatever the payment says', async () => {
    const { api, order } = await startedOrder();
    const event = await pay.refunded(order.providerPaymentId!, 'PAYMENT.CAPTURE.REVERSED');
    expect(event.status).toBe(200);
    expect((await shop.call('GET', api)).body.status).toBe('refunded');
  });

  it('records an order refunded before its payment was ever saved', async () => {
    const { token, order, checkoutId, name } = await pay.approvedOrder();
    await payPalPayments(TEST_PAYPAL, shop.paypal.send).capture(checkoutId, order.id);
    shop.paypal.captureOf(checkoutId).status = 'REFUNDED';
    const event = await pay.event('PAYMENT.CAPTURE.REFUNDED', { id: 'R', custom_id: order.id });
    expect(event.status).toBe(200);
    expect((await shop.rowOf(token)).status).toBe('refunded');
    expect(await db.select().from(groups).where(eq(groups.name, name))).toHaveLength(0);
    expect(shop.mails).toHaveLength(0);
  });
});
