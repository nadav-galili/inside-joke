import { SHOP_LOCALES, SHOP_PRODUCT_IDS, type OrderView } from '@insidejoke/shared';
import { readdirSync, readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  homePage,
  orderPage,
  paymentProblemPage,
  productPage,
  testPayPage,
  watchPage,
  type PageContext,
} from './index.ts';
import { stringsFor } from './i18n.ts';
import { inviteNotFoundPage, joinPage } from './join.ts';

const seller = {
  name: 'Test Owner',
  id: '000000000',
  address: '1 Test St, Testville',
  phone: '00-0000000',
  email: 'help@shop.test',
};
const ctx = (locale: 'en' | 'he', extra: Partial<PageContext> = {}): PageContext => ({
  locale,
  publicUrl: 'https://shop.test',
  supportEmail: 'help@shop.test',
  seller,
  ...extra,
});
const EVIL = `</script><img src=x onerror="alert(1)">`;
const order = (extra: Partial<OrderView> = {}): OrderView => ({
  product: 'league_awards',
  locale: 'en',
  status: 'paid',
  name: 'Sunday Regrets',
  test: false,
  inviteUrl: 'https://shop.test/join/abc123DEF456',
  watchUrl: null,
  members: [],
  films: [],
  canRefund: true,
  ...extra,
});
const text = async (page: unknown) => String(await page);

/** Every page a stranger can open, per language. */
const pagesIn = (locale: 'en' | 'he') => ({
  home: homePage(ctx(locale)),
  league: productPage(ctx(locale), 'league_awards'),
  birthday: productPage(ctx(locale), 'birthday_film'),
  order: orderPage(ctx(locale), 'tok', order({ locale })),
  watch: watchPage(ctx(locale), {
    product: 'birthday_film',
    name: 'Maya',
    test: false,
    films: [{ id: 'f1', kind: 'birthday', title: 'T', playUrl: '/v.mp4', downloadUrl: '/d.mp4' }],
  }),
  problem: paymentProblemPage(ctx(locale), 'not_paid', 'league_awards'),
  join: joinPage('https://shop.test', 'abc123DEF456', {
    locale,
    name: 'Sunday Regrets',
    product: 'league_awards',
  }),
  noInvite: inviteNotFoundPage(locale),
});

describe.each(SHOP_LOCALES)('shop pages in %s', (locale) => {
  it('render whole, in the right language and direction', async () => {
    for (const [name, page] of Object.entries(pagesIn(locale))) {
      const out = await text(page);
      expect(out, name).toMatch(/^<!doctype html>/i);
      expect(out, name).toContain(`lang="${locale}"`);
      expect(out, name).toContain(`dir="${locale === 'he' ? 'rtl' : 'ltr'}"`);
      const seen = out.replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
      expect(seen, name).not.toMatch(/undefined|\[object |\{(name|price|person)\}/);
    }
  });

  it('ask nobody else for anything', async () => {
    for (const [name, page] of Object.entries(pagesIn(locale))) {
      const out = await text(page);
      const loaded = [...out.matchAll(/(?:src=|url\(|<link[^>]*href=)["']?(https?:[^"')\s]+)/g)];
      const foreign = loaded.map((m) => m[1]!).filter((u) => !u.startsWith('https://shop.test'));
      expect(foreign, name).toEqual([]);
    }
  });

  it('have scripts that parse', async () => {
    for (const [name, page] of Object.entries(pagesIn(locale))) {
      const out = await text(page);
      for (const [, code] of out.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)) {
        expect(() => new Script(`(async () => {${code}\n})`), name).not.toThrow();
      }
    }
  });

  it('show the seller before the pay button, and only details that are set', async () => {
    for (const product of SHOP_PRODUCT_IDS) {
      const out = await text(productPage(ctx(locale), product));
      const beforePay = out.slice(0, out.indexOf('id="pay"'));
      for (const detail of Object.values(seller)) expect(beforePay).toContain(detail);
      const unset = await text(productPage(ctx(locale, { seller: undefined }), product));
      for (const detail of [seller.id, seller.address, seller.phone]) {
        expect(unset).not.toContain(detail);
      }
    }
  });

  it('name both AI services where a face or a text is asked for', async () => {
    const { league, join } = pagesIn(locale);
    for (const page of [league, join]) {
      const out = await text(page);
      expect(out).toContain('Anthropic');
      expect(out).toMatch(/\bfal\b/);
    }
  });
});

it('names prices in shekels only on Hebrew pages', async () => {
  const body = async (page: unknown) =>
    (await text(page)).replace(/<(script|style)[\s\S]*?<\/\1>/g, '');
  for (const [name, page] of Object.entries(pagesIn('he'))) {
    expect(await body(page), name).not.toContain('$');
  }
  expect(await body(homePage(ctx('he')))).toContain('₪');
  expect(await body(homePage(ctx('en')))).toContain('$14.99');
});

it('never lets a name become markup', async () => {
  const films = [
    { id: 'f1', kind: 'champion' as const, title: EVIL, playUrl: '/v.mp4', downloadUrl: '/d.mp4' },
  ];
  const pages = [
    orderPage(ctx('en'), 'tok', order({ name: EVIL })),
    watchPage(ctx('en'), { product: 'league_awards', name: EVIL, test: false, films }),
    joinPage('https://shop.test', 'abc123DEF456', {
      locale: 'en',
      name: EVIL,
      product: 'league_awards',
    }),
    testPayPage(ctx('en'), {
      product: 'league_awards',
      name: EVIL,
      payUrl: '/shop/test-pay/t',
      cancelUrl: '/league',
    } as Parameters<typeof testPayPage>[1]),
  ];
  for (const page of pages) expect(await text(page)).not.toContain('<img src=x');
});

it('keeps a test code out of every link and out of what a preview reads', async () => {
  const code = 'c0de</script>';
  const out = await text(productPage(ctx('en'), 'league_awards', undefined, { code }));
  expect(out).toContain('Test order. No money moves.');
  expect(out).toContain('"testCode":"c0de');
  expect(out).not.toContain('c0de</script>');
  expect(out).not.toMatch(/(href|content|action)="[^"]*c0de/);
  expect(await text(productPage(ctx('en'), 'league_awards'))).not.toContain('Test order');
});

it('keeps films and orders out of search engines and faces out of previews', async () => {
  const { watch, order: control } = pagesIn('en');
  expect(await text(watch)).toContain('noindex');
  expect(await text(control)).toContain('noindex');
  const preview = /property="og:image" content="([^"]+)"/.exec(await text(watch))?.[1];
  expect(preview).toContain('/og-watch.jpg');
});

/** `unauthorized` is for the admin's page. Files that answer PayPal and the development uploads, never a page. */
const UNSEEN = ['webhook.ts', 'dev-storage.ts'];
it('has a sentence for every error the shop API answers with', () => {
  const dir = new URL('../', import.meta.url);
  const source = readdirSync(dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !UNSEEN.includes(f))
    .map((f) => readFileSync(new URL(f, dir), 'utf8'))
    .join('\n');
  const codes = new Set(
    [...source.matchAll(/(?:error: |Refused\()'([a-z_]+)'/g)].map((m) => m[1]!),
  );
  expect(codes.size).toBeGreaterThan(10);
  for (const locale of SHOP_LOCALES) {
    const s = stringsFor(locale);
    const known = { ...s.product.errors, ...s.order.errors, ...s.join.errors };
    expect([...codes].filter((c) => c !== 'unauthorized' && !(c in known))).toEqual([]);
  }
});
