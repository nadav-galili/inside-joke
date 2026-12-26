import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachment, r2Storage } from '../storage.ts';
import { SHOP_ASSETS_DIR } from './assets.ts';
import { shopFromEnv } from './config.ts';
import { isBot } from './counts.ts';
import { withoutSecrets } from './secrets.ts';

describe('shop settings', () => {
  afterEach(() => vi.restoreAllMocks());
  const seller = {
    SHOP_SELLER_NAME: 'n',
    SHOP_SELLER_ID: 'i',
    SHOP_SELLER_ADDRESS: 'a',
    SHOP_SELLER_PHONE: 'p',
    SHOP_SUPPORT_EMAIL: 'e',
  };
  const paypal = {
    SHOP_PAYMENTS: 'paypal',
    PAYPAL_ENV: 'live',
    PAYPAL_CLIENT_ID: 'a',
    PAYPAL_CLIENT_SECRET: 'b',
    PAYPAL_WEBHOOK_ID: 'c',
    ...seller,
  };
  const read = (env: Record<string, string | undefined>) => shopFromEnv(env, 'https://x.test');

  it('is off, pretend or real', () => {
    expect(read({})).toBeNull();
    expect(read({ SHOP_PAYMENTS: '' })).toBeNull();
    expect(Object.keys(read({ SHOP_PAYMENTS: 'test' })!.payments)).toEqual(['test']);
    expect(read(paypal)!.payments.paypal!.name).toBe('paypal');
    expect(read(paypal)!.payments.test).toBeUndefined();
    expect(read(paypal)!.seller).toEqual({
      name: 'n',
      id: 'i',
      address: 'a',
      phone: 'p',
      email: 'e',
    });
  });

  it('is off with a log line, never an error, when it is set up wrong', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const wrong: [Record<string, string | undefined>, string][] = [
      [{ SHOP_PAYMENTS: 'yes' }, 'SHOP_PAYMENTS'],
      [{ SHOP_PAYMENTS: 'test', PAYPAL_ENV: 'live' }, 'PAYPAL_ENV=live'],
      [{ ...paypal, PAYPAL_ENV: 'prod' }, 'PAYPAL_ENV'],
      [{ ...paypal, PAYPAL_ENV: undefined }, 'PAYPAL_ENV'],
      [{ ...paypal, PAYPAL_CLIENT_ID: undefined }, 'PAYPAL_CLIENT_ID'],
      [{ ...paypal, PAYPAL_CLIENT_SECRET: undefined }, 'PAYPAL_CLIENT_SECRET'],
      [{ ...paypal, PAYPAL_WEBHOOK_ID: undefined }, 'PAYPAL_WEBHOOK_ID'],
      [{ ...paypal, RESEND_API_KEY: 'x' }, 'MAIL_FROM'],
    ];
    for (const [env, reason] of wrong) {
      expect(read(env)).toBeNull();
      expect(log.mock.lastCall![0]).toMatch(/^the shop stays off/);
      expect(log.mock.lastCall![0]).toContain(reason);
    }
  });

  it('treats PayPal’s play money on a public server as pretend, behind the code', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sandbox = { ...paypal, PAYPAL_ENV: 'sandbox', NODE_ENV: 'production' };
    expect(read(sandbox)).toBeNull();
    expect(log.mock.lastCall![0]).toContain('SHOP_TEST_CODE');
    const shop = read({ ...sandbox, SHOP_TEST_CODE: 'c' })!;
    expect(shop.payments.paypal).toBeUndefined();
    expect(shop.payments.test!.name).toBe('test');
    expect(shop.testCode).toBe('c');
    expect(read({ ...sandbox, NODE_ENV: undefined })!.payments.paypal!.name).toBe('paypal');
  });

  it('stays closed, without stopping the API, until the seller is named', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const name of Object.keys(seller)) {
      expect(read({ ...paypal, [name]: undefined })).toBeNull();
      expect(log.mock.lastCall![0]).toContain(name);
    }
  });

  it('gives pretend orders on a public server only to whoever has the code', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const production = { SHOP_PAYMENTS: 'test', NODE_ENV: 'production' };
    expect(read(production)).toBeNull();
    expect(log.mock.lastCall![0]).toContain('SHOP_TEST_CODE');
    expect(read({ ...production, SHOP_TEST_CODE: 'c' })!.testCode).toBe('c');
    const both = read({ ...paypal, NODE_ENV: 'production', SHOP_TEST_CODE: 'c' })!;
    expect([both.payments.paypal?.name, both.payments.test?.name]).toEqual(['paypal', 'test']);
  });

  it('leaves no secret in what goes to Sentry', () => {
    const event = withoutSecrets({
      message: 'at /o/TOKEN1 and /shop/api/orders/TOKEN2/film',
      request: {
        url: 'https://x.test/league?from=a&test=CODE1',
        data: '{"testCode":"CODE1","email":"a@b.c"}',
        query_string: 'from=a&test=CODE1',
      },
    });
    expect(JSON.stringify(event)).not.toMatch(/TOKEN|CODE1|a@b/);
    expect(event.request.url).toContain('/league?from=a');
  });

  it('finds the assets from the source and from the build', () => {
    expect(SHOP_ASSETS_DIR).toMatch(/apps\/api\/assets\/shop\/$/);
    expect(existsSync(SHOP_ASSETS_DIR)).toBe(true);
  });

  it('knows a bot from a phone', () => {
    for (const bot of [
      undefined,
      'Googlebot/2.1',
      'facebookexternalhit/1.1',
      'curl/8',
      'WhatsApp/2',
    ]) {
      expect(isBot(bot)).toBe(true);
    }
    expect(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1')).toBe(
      false,
    );
    expect(isBot('Mozilla/5.0 (Linux; Android 12; CUBOT NOTE 30) Chrome/120')).toBe(false);
  });

  it('names a download, in Hebrew too', async () => {
    expect(attachment('המלך "2".mp4')).toBe(
      `attachment; filename="2.mp4"; filename*=UTF-8''${encodeURIComponent('המלך 2 .mp4')}`,
    );
    expect(attachment('שלום.mp4')).toContain('filename="film.mp4"');
    expect(attachment("a\r\nb/../(it's).mp4")).toMatch(
      /^attachment; filename="a b .. \(it's\).mp4";/,
    );
    expect(() => attachment('\ud800.mp4')).not.toThrow();
    const config = { accountId: 'a', bucket: 'b', accessKeyId: 'k', secretAccessKey: 's' };
    const url = new URL(await r2Storage(config).readUrl('videos/1.mp4', 'שלום.mp4'));
    expect(url.searchParams.get('response-content-disposition')).toBe(attachment('שלום.mp4'));
    expect(await r2Storage(config).readUrl('videos/1.mp4')).not.toContain('disposition');
  });
});
