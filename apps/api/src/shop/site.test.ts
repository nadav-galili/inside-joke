import { shopCounts, type Db } from '@insidejoke/db';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RATE_LIMITS } from '../limits.ts';
import { DEFAULT_SHOP_RATE_LIMITS } from './access.ts';
import { payPalEvents } from './test/events.ts';
import { ADMIN_TOKEN, openTestDb, scriptFor, testDbUrl, testShop } from './test/kit.ts';

const PHONE = {
  'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1',
};
const SHOP_PAGES = ['/', '/league', '/birthday', '/he', '/he/league', '/he/birthday'];

describe.skipIf(!testDbUrl)('the shop’s site', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openTestDb('shop_site');
  });
  beforeEach(async () => {
    await db.delete(shopCounts);
  });

  it('serves its pages, and none of them when the shop is off', async () => {
    const shop = testShop(db);
    const off = testShop(db, { app: { shop: undefined } });
    for (const page of SHOP_PAGES) {
      const on = await shop.call('GET', page, undefined, PHONE);
      expect([on.status, on.headers.get('content-type')]).toEqual([
        200,
        'text/html; charset=UTF-8',
      ]);
      expect((await off.call('GET', page)).status).toBe(404);
    }
    for (const page of [
      '/shop/stats',
      '/shop/assets/x.mp4',
      '/o/x',
      '/w/x',
      '/shop/api/orders/x',
    ]) {
      expect((await off.call('GET', page)).status).toBe(404);
    }
    expect((await off.call('POST', '/shop/api/orders', shop.NEW_ORDER)).status).toBe(404);
    expect((await off.call('POST', '/webhooks/paypal', {})).status).toBe(404);
    expect((await off.call('GET', '/privacy')).status).toBe(200);
  });

  it('keeps order pages out of caches and search results', async () => {
    const shop = testShop(db);
    const { token, api } = await shop.paidOrder({ name: '<script>alert(1)</script>' });
    for (const url of [`/o/${token}`, api]) {
      const { headers } = await shop.call('GET', url);
      expect(headers.get('cache-control')).toBe('private, no-store');
      expect(headers.get('x-robots-tag')).toContain('noindex');
      expect(headers.get('referrer-policy')).toBe('no-referrer');
    }
    expect((await shop.call('GET', `/o/${token}`)).text).not.toContain('<script>alert(1)');
  });

  it('offers a pretend payment page only with pretend payments', async () => {
    const shop = testShop(db);
    const { token, checkoutUrl, order } = await shop.openOrder();
    expect(checkoutUrl).toBe(`https://shop.test/shop/test-pay/${token}`);
    expect(order.provider).toBe('test');
    expect((await shop.call('GET', `/shop/test-pay/${token}`)).status).toBe(200);
    expect((await shop.call('GET', `/shop/return/${token}`)).status).toBe(402);
    const real = testShop(db, { payments: 'paypal' });
    const other = await real.openOrder();
    for (const t of [token, other.token]) {
      expect((await real.call('POST', `/shop/test-pay/${t}`)).status).toBe(404);
    }
    // An order opened on pretend payments can't be settled once real ones are on.
    expect((await real.call('GET', `/shop/return/${token}`)).status).toBe(402);
    expect((await shop.call('POST', '/webhooks/paypal', {})).status).toBe(404);
  });

  it('lets the owner’s code open pretend orders while everyone else pays', async () => {
    const testCode = 'let me in/+&please';
    const three = { requests: 3, windowMs: 60_000 };
    const options = { payments: 'paypal', testCode, rateLimits: { wrongTestCode: three } } as const;
    const shop = testShop(db, options);
    await db.execute('delete from orders');
    const code = encodeURIComponent(testCode);
    const url = `/league?test=${code}&from=reddit`;
    const page = await shop.call('GET', url, undefined, PHONE);
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    expect(page.text).toContain(`"testCode":"${testCode}"`);
    expect(page.text).not.toContain(code);
    const plain = await shop.call('GET', '/league?from=reddit', undefined, PHONE);

    const owner = await shop.openOrder({ testCode, source: 'reddit' });
    expect(owner.checkoutUrl).toContain('/shop/test-pay/');
    expect(owner.order).toMatchObject({ provider: 'test', source: null });
    await shop.call('POST', `/shop/test-pay/${owner.token}`);
    await shop.call('GET', `/shop/return/${owner.token}`);
    const buyer = await shop.openOrder({ source: 'reddit' });
    expect(buyer.order.provider).toBe('paypal');
    // The pretend page doesn't open for an order that has to be paid.
    expect((await shop.call('POST', `/shop/test-pay/${buyer.token}`)).status).toBe(404);
    expect((await shop.call('GET', `/shop/return/${buyer.token}`)).status).toBe(402);

    const auth = { authorization: `Bearer ${ADMIN_TOKEN}` };
    const { body } = await shop.call('GET', '/shop/stats', undefined, auth);
    expect(body.visits).toBe(1);
    expect(body.live).toMatchObject({ checkouts: 1, paidOrders: 0, revenueCents: {} });
    expect(body.test).toMatchObject({ checkouts: 1, paidOrders: 1 });
    expect(body.sources).toContainEqual({
      source: 'reddit',
      visits: 1,
      checkouts: 1,
      paidOrders: 0,
    });
    expect((await shop.call('POST', `${owner.api}/refund`)).body.status).toBe('refunded');
    expect(shop.paypal.state.refunds).toBe(0);

    // A wrong code is told nothing on the page, never pays by accident, and soon stops working.
    const wrong = await shop.call('GET', '/league?test=nope', undefined, PHONE);
    expect(wrong.text).toBe((await shop.call('GET', '/league', undefined, PHONE)).text);
    expect(plain.status).toBe(200);
    const order = (given: string) =>
      shop.call('POST', '/shop/api/orders', { ...shop.NEW_ORDER, testCode: given });
    for (const given of ['nope', 'let me in']) {
      const res = await order(given);
      expect([res.status, res.body]).toEqual([403, { error: 'bad_test_code' }]);
    }
    expect((await order(testCode)).status).toBe(429);
  });

  it('records orders paid with PayPal’s play money as test orders', async () => {
    const shop = testShop(db, { payments: 'sandbox', testCode: 'code' });
    await db.execute('delete from orders');
    const refused = await shop.call('POST', '/shop/api/orders', shop.NEW_ORDER);
    expect([refused.status, refused.body]).toEqual([403, { error: 'test_code_required' }]);
    const { token, api, checkoutUrl, order } = await shop.openOrder({ testCode: 'code' });
    expect(checkoutUrl).toContain('sandbox.paypal.com');
    expect(order.provider).toBe('test');
    shop.paypal.approve(order.providerOrderId!, 'US');
    // Settled by the event, so those are heard too.
    const event = await payPalEvents(shop).approved(order.providerOrderId!);
    expect(event.status).toBe(200);
    expect((await shop.call('GET', api)).body).toMatchObject({ status: 'paid', test: true });
    expect((await shop.call('POST', `/shop/test-pay/${token}`)).status).toBe(404);
    const auth = { authorization: `Bearer ${ADMIN_TOKEN}` };
    const { body } = await shop.call('GET', '/shop/stats', undefined, auth);
    expect(body.live).toMatchObject({ paidOrders: 0, revenueCents: {} });
    expect(body.test.paidOrders).toBe(1);
    expect((await shop.call('POST', `${api}/refund`)).body.status).toBe('refunded');
    expect(shop.paypal.state.refunds).toBe(1);
  });

  it('opens nothing without the code when every payment is pretend', async () => {
    const shop = testShop(db, { testCode: 'code' });
    const res = await shop.call('POST', '/shop/api/orders', shop.NEW_ORDER);
    expect([res.status, res.body]).toEqual([403, { error: 'test_code_required' }]);
    expect((await shop.openOrder({ testCode: 'code' })).order.provider).toBe('test');
  });

  it('counts people, checkouts and sales by link, and reports them to the owner only', async () => {
    const shop = testShop(db, { payments: 'paypal' });
    await db.execute('delete from orders');
    await shop.call('GET', '/league?from=reddit-1', undefined, PHONE);
    await shop.call('GET', '/league?from=reddit-1', undefined, PHONE);
    await shop.call('GET', '/?from=Bad%20Source!', undefined, PHONE);
    await shop.call('GET', '/league', undefined, { 'user-agent': 'WhatsApp/2.23.20' });
    await shop.call('GET', '/league');
    await shop.call('HEAD', '/league', undefined, PHONE);
    await shop.paidOrder({ source: 'reddit-1' });
    const hebrew = await shop.paidOrder({ source: 'reddit-1', locale: 'he' });
    await shop.openOrder();
    const back = await shop.paidOrder();
    await shop.call('POST', `${back.api}/refund`);
    const pretend = testShop(db);
    await pretend.paidOrder({ source: 'reddit-1' });

    const stats = (headers = {}) => shop.call('GET', '/shop/stats', undefined, headers);
    expect((await stats()).status).toBe(401);
    expect((await stats({ authorization: 'Bearer nope' })).status).toBe(401);
    const { status, body, text } = await stats({ authorization: `Bearer ${ADMIN_TOKEN}` });
    expect(status).toBe(200);
    expect(body.visits).toBe(3);
    expect(body.live).toMatchObject({
      checkouts: 4,
      paidOrders: 3,
      refunds: 1,
      filmsDelivered: 0,
      revenueCents: { USD: 1499, ILS: hebrew.order.amountCents },
    });
    expect(body.test).toMatchObject({ checkouts: 1, paidOrders: 1, refunds: 0 });
    expect(body.sources).toContainEqual({
      source: 'reddit-1',
      visits: 2,
      checkouts: 2,
      paidOrders: 2,
    });
    expect(body.sources).toContainEqual({ source: '', visits: 1, checkouts: 2, paidOrders: 1 });
    expect(text).not.toMatch(/example\.com|Sunday/);
    const closed = testShop(db, { adminToken: undefined });
    const headers = { authorization: 'Bearer undefined' };
    expect((await closed.call('GET', '/shop/stats', undefined, headers)).status).toBe(404);
  });

  it('answers 404 to anything in a path that can’t be one of our secrets', async () => {
    const queries = vi.spyOn(db, 'select');
    const shop = testShop(db, { payments: 'paypal', testCode: 'code' });
    const { token, api } = await shop.paidOrder();
    const nul = `${token.slice(0, 31)}%00`;
    const bad = [nul, '%00', '%ff%fe', '%0a', "'", `${token}x`, token.slice(1), 'a'.repeat(5000)];
    queries.mockClear();
    for (const value of bad) {
      for (const [method, url] of [
        ['GET', `/o/${value}`],
        ['GET', `/w/${value}`],
        ['GET', `/shop/return/${value}`],
        ['GET', `/shop/test-pay/${value}`],
        ['POST', `/shop/test-pay/${value}`],
        ['GET', `/shop/api/orders/${value}`],
        ['DELETE', `/shop/api/orders/${value}`],
        ['POST', `/shop/api/orders/${value}/scripts`],
        ['POST', `/shop/api/orders/${value}/film`],
        ['POST', `/shop/api/orders/${value}/refund`],
        ['GET', `/join/${value}`],
        ['POST', `/join/${value}`],
        ['POST', `/join/${value}/upload-url`],
        ['GET', `/m/${value}`],
        ['POST', `/m/${value}/remove`],
        ['POST', `/m/${value}/videos/x/remove`],
      ] as const) {
        expect([url, (await shop.call(method, url)).status]).toEqual([url, 404]);
      }
    }
    expect(queries).not.toHaveBeenCalled();

    // Behind a good link, a bad film id is a 404 too, and a bad video id just goes back.
    for (const id of bad) {
      const res = await shop.call('POST', `${api}/films/${id}/rewrite`);
      expect([res.status, res.body]).toEqual([404, { error: 'not_found' }]);
      const script = scriptFor([crypto.randomUUID()]);
      expect((await shop.call('PUT', `${api}/films/${id}/script`, { script })).status).toBe(404);
    }
    const { manage } = await shop.join(api, 'Dani');
    expect((await shop.call('POST', `${manage}/videos/%00/remove`)).status).toBe(303);
    queries.mockRestore();
  });

  describe('limits', () => {
    const from = (ip: string) => ({ 'x-real-ip': ip });

    it('lets 40 people on one wifi join while the order page polls', async () => {
      const shop = testShop(db, {
        app: { rateLimits: DEFAULT_RATE_LIMITS },
        rateLimits: DEFAULT_SHOP_RATE_LIMITS,
      });
      const wifi = from('9.9.9.9');
      const { api } = await shop.paidOrder();
      const { inviteUrl } = (await shop.call('GET', api, undefined, wifi)).body;
      const invite = inviteUrl.replace('https://shop.test', '');
      const statuses = new Set<number>();
      const hit = async (method: string, url: string) =>
        statuses.add((await shop.call(method, url, undefined, wifi)).status);
      for (let person = 0; person < 40; person++) {
        // Page, upload link, and a join that fails for want of a photo, all three times.
        for (let attempt = 0; attempt < 3; attempt++) {
          await hit('GET', invite);
          await hit('POST', `${invite}/upload-url`);
          await hit('POST', invite);
        }
      }
      for (let poll = 0; poll < 150; poll++) await hit('GET', api);
      expect([...statuses].sort()).toEqual([200, 400]);
    });

    it('stops guessing at links without stopping real ones on the same wifi', async () => {
      const shop = testShop(db, {
        rateLimits: { unknownToken: { requests: 3, windowMs: 60_000 } },
      });
      const { api } = await shop.paidOrder();
      const { api: second } = await shop.paidOrder();
      const get = async (url: string, ip: string) =>
        (await shop.call('GET', url, undefined, from(ip))).status;
      expect(await get(api, '1.1.1.1')).toBe(200);
      const guesses = [];
      for (const kind of ['/o/', '/w/', '/shop/api/orders/', '/shop/return/', '/o/']) {
        guesses.push(await get(kind + crypto.randomUUID(), '1.1.1.1'));
      }
      expect(guesses).toEqual([404, 404, 404, 429, 429]);
      // A lucky guess past the limit learns nothing; a page already open goes on working.
      expect(await get(second, '1.1.1.1')).toBe(429);
      expect(await get(api, '1.1.1.1')).toBe(200);
      expect(await get(second, '2.2.2.2')).toBe(200);
    });

    it('limits one link and new orders by themselves', async () => {
      const two = { requests: 2, windowMs: 60_000 };
      const shop = testShop(db, { rateLimits: { token: two, createOrder: two } });
      const { api: a } = await shop.openOrder();
      const { api: b } = await shop.openOrder();
      const get = async (url: string, ip: string) =>
        (await shop.call('GET', url, undefined, from(ip))).status;
      expect([await get(a, '1'), await get(a, '2'), await get(a, '3')]).toEqual([200, 200, 429]);
      expect(await get(b, '1')).toBe(200);
      const third = await shop.call('POST', '/shop/api/orders', shop.NEW_ORDER);
      expect([third.status, third.body]).toEqual([429, { error: 'rate_limited' }]);
      expect(Number(third.headers.get('retry-after'))).toBeGreaterThan(0);
    });
  });

  it('serves films in parts, as iOS Safari needs', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'shop-assets-'));
    await mkdir(path.join(dir, 'films'));
    await writeFile(path.join(dir, 'films/a.mp4'), '0123456789');
    await writeFile(path.join(dir, 'a.woff2'), 'x');
    await writeFile(path.join(dir, '.env'), 'secret');
    const shop = testShop(db, { assetsDir: dir });
    const get = (range?: string, more = {}) =>
      shop.call('GET', '/shop/assets/films/a.mp4', undefined, {
        ...(range ? { range } : {}),
        ...more,
      });

    const whole = await get();
    expect([whole.status, whole.text]).toEqual([200, '0123456789']);
    expect(whole.headers.get('content-type')).toBe('video/mp4');
    expect(whole.headers.get('accept-ranges')).toBe('bytes');
    expect(whole.headers.get('cache-control')).toContain('max-age=604800');
    const hashed = await shop.call('GET', '/shop/assets/a.woff2?v=abc');
    expect(hashed.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(hashed.headers.get('content-type')).toBe('font/woff2');

    for (const [range, text, contentRange] of [
      ['bytes=0-1', '01', 'bytes 0-1/10'],
      ['bytes=4-', '456789', 'bytes 4-9/10'],
      ['bytes=8-99', '89', 'bytes 8-9/10'],
      ['bytes=-3', '789', 'bytes 7-9/10'],
    ] as const) {
      const part = await get(range);
      expect([part.status, part.text]).toEqual([206, text]);
      expect(part.headers.get('content-range')).toBe(contentRange);
      expect(part.headers.get('content-length')).toBe(String(text.length));
    }
    const past = await get('bytes=10-');
    expect([past.status, past.headers.get('content-range')]).toEqual([416, 'bytes */10']);
    expect((await get('bytes=0-1', { 'if-range': '"old"' })).status).toBe(200);
    const etag = whole.headers.get('etag')!;
    expect((await get(undefined, { 'if-none-match': etag })).status).toBe(304);
    for (const bad of [
      '.env',
      '%2e%2e/%2e%2e/package.json',
      'films',
      'films/%2e%2e/.env',
      'no.mp4',
    ]) {
      expect((await shop.call('GET', `/shop/assets/${bad}`)).status).toBe(404);
    }
  });
});
