import type { Db } from '@insidejoke/db';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { shopFromEnv } from './config.ts';
import { openTestDb, testDbUrl, testShop } from './test/kit.ts';

const env = { SHOP_PAYMENTS: 'test' };
const localesOf = (SHOP_LOCALES?: string) =>
  shopFromEnv({ ...env, SHOP_LOCALES }, 'https://x.test')?.locales;

describe('the languages the shop sells in', () => {
  it('are English alone until Hebrew is asked for', () => {
    expect(localesOf()).toEqual(['en']);
    expect(localesOf('')).toEqual(['en']);
    expect(localesOf('en, he')).toEqual(['en', 'he']);
  });

  it('keep the shop off when they make no sense', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(localesOf('en,fr')).toBeUndefined();
    expect(log.mock.lastCall![0]).toContain('SHOP_LOCALES');
    log.mockRestore();
  });
});

describe.skipIf(!testDbUrl)('a shop in English alone', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openTestDb('shop_locales');
  });

  it('leads Hebrew links to English and offers no way to Hebrew', async () => {
    const shop = testShop(db, { locales: ['en'] });
    for (const [from, to] of [
      ['/he', '/'],
      ['/he/league?from=reddit', '/league?from=reddit'],
      ['/he/birthday', '/birthday'],
    ] as const) {
      const res = await shop.call('GET', from);
      expect([res.status, res.headers.get('location')]).toEqual([302, to]);
    }
    for (const page of ['/', '/league', '/birthday']) {
      const { status, text } = await shop.call('GET', page);
      expect(status).toBe(200);
      expect(text).not.toMatch(/hreflang|₪|href="\/he/);
    }
    // Both languages: the link is there.
    expect((await testShop(db).call('GET', '/league')).text).toContain('href="/he/league"');
  });

  it('sells in dollars only, and keeps the legal pages in Hebrew', async () => {
    const shop = testShop(db, { locales: ['en'] });
    await expect(shop.openOrder({ locale: 'he' })).rejects.toThrow('400');
    expect((await shop.openOrder()).order.currency).toBe('USD');
    for (const page of ['/he/terms', '/he/privacy', '/he/cancel', '/he/support']) {
      expect((await shop.call('GET', page)).status).toBe(200);
    }
  });
});
