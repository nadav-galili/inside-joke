import {
  AI_CONSENT_VERSION,
  formatPrice,
  MAX_CAST,
  MAX_FILM_TEXT,
  SHOP_PRODUCTS,
  type OrderView,
} from '@insidejoke/shared';
import { html } from 'hono/html';
import { fmt, stringsFor } from './i18n.ts';
import { layout } from './layout.ts';
import { marquee, sellerRows, type SoldFilm } from './parts.ts';
import type { Page, PageContext, Receipt } from './types.ts';

/** What was bought, when, for how much and from whom: the written record a sale needs. */
function receiptBlock({ locale, seller }: PageContext, view: OrderView, receipt: Receipt): Page {
  const s = stringsFor(locale);
  const t = s.order.receipt;
  const words = view.product === 'league_awards' ? s.home.league : s.home.birthday;
  const amount = (receipt.amountCents / 100).toFixed(2);
  const money = `${receipt.currency === 'ILS' ? '₪' : '$'}${amount}`;
  const date = new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-US', {
    dateStyle: 'long',
    timeZone: locale === 'he' ? 'Asia/Jerusalem' : 'UTC',
  }).format(receipt.paidAt);
  const row = (label: string, value: Page | string) =>
    html`<div>
      <dt>${label}</dt>
      <dd>${value}</dd>
    </div>`;
  return html`<section class="receipt">
    <h2 class="h3">${t.title}</h2>
    <dl class="facts">
      ${row(t.number, html`<bdi>${receipt.number}</bdi>`)} ${row(t.date, date)}
      ${row(t.what, html`${words.name}: <bdi>${view.name}</bdi>`)}
      ${row(t.amount, html`<span class="ltr">${money}</span>${view.test ? ` (${t.test})` : ''}`)}
      ${sellerRows(seller, locale)}
    </dl>
  </section>`;
}

/** The buyer's control room. The script draws it from the order and keeps it current. */
export function orderPage(
  ctx: PageContext,
  token: string,
  view: OrderView,
  receipt?: Receipt,
): Page {
  const { locale } = ctx;
  const s = stringsFor(locale);
  const t = s.order;
  const product = SHOP_PRODUCTS[view.product];
  const sign =
    view.status === 'refunded'
      ? t.sign.refunded
      : view.status === 'pending'
        ? t.sign.pending
        : t.sign.casting;
  return layout({
    locale,
    title: fmt(t.title, { name: view.name }),
    styles: ['order.css', 'order-films.css'],
    scripts: [
      'kit.js',
      'order-state.js',
      'order-people.js',
      'order-brief.js',
      'order-script.js',
      'order-ready.js',
      'order-main.js',
      'order-leave.js',
    ],
    data: {
      token,
      view,
      t,
      kinds: product.films.map((f) => ({
        kind: f.kind,
        style: f.defaultStyle,
        title: s.common.films[f.kind as SoldFilm],
      })),
      maxCast: MAX_CAST,
      maxText: MAX_FILM_TEXT,
      price: formatPrice(product, locale),
      aiConsentVersion: AI_CONSENT_VERSION,
      supportEmail: ctx.supportEmail ?? null,
    },
    body: html`<main class="wrap narrow order">
      ${view.test ? html`<p class="test-note">${t.test}</p>` : ''}
      <h1 class="sr">${fmt(t.title, { name: view.name }, true)}</h1>
      ${marquee(view.name, html`<span class="low red" id="status" role="status">${sign}</span>`)}
      <div id="app"><noscript>${t.noscript}</noscript></div>
      ${receipt ? receiptBlock(ctx, view, receipt) : ''}
    </main>`,
  });
}
