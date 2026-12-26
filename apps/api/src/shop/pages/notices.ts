import { formatPrice, SHOP_PRODUCTS, type ShopProductId } from '@insidejoke/shared';
import { html } from 'hono/html';
import { fmt, localPath, stringsFor } from './i18n.ts';
import { layout } from './layout.ts';
import type { Page, PageContext, PaymentProblem } from './types.ts';

/** Short pages with one thing to say. */
const notice = (ctx: PageContext, title: string, body: Page): Page =>
  layout({
    locale: ctx.locale,
    title,
    body: html`<main class="narrow wrap message">
      <h1>${title}</h1>
      ${body}
    </main>`,
  });

export function paymentProblemPage(
  ctx: PageContext,
  problem: PaymentProblem,
  product: ShopProductId,
): Page {
  const t = stringsFor(ctx.locale).problem;
  const [title, text] = t[problem] as [string, string];
  const home = html`<a class="btn quiet" href="${localPath(ctx.locale, '/')}">${t.home}</a>`;
  const next = {
    // The same address: the return page asks the payment service again, and never charges twice.
    payment_unavailable: html`<a class="btn" href="">${t.check}</a> ${home}`,
    not_paid: html`<a class="btn" href="${localPath(ctx.locale, SHOP_PRODUCTS[product].path)}"
        >${t.again}</a
      >
      ${home}`,
    blocked_country: home,
  }[problem];
  return notice(
    ctx,
    title,
    html`<p>${text}</p>
      ${next}
      ${
        ctx.supportEmail
          ? html`<p class="small muted">
              ${t.help} <a class="ltr" href="mailto:${ctx.supportEmail}">${ctx.supportEmail}</a>
            </p>`
          : ''
      }`,
  );
}

export function testPayPage(
  ctx: PageContext,
  order: { name: string; product: ShopProductId; payUrl: string; cancelUrl: string },
): Page {
  const s = stringsFor(ctx.locale);
  const t = s.testPay;
  const words = order.product === 'league_awards' ? s.home.league : s.home.birthday;
  return notice(
    ctx,
    t.title,
    html`<p class="test-note">${t.banner}</p>
      <p>${t.text}</p>
      <p><b>${fmt(t.item, { product: words.name, name: order.name }, true)}</b></p>
      <form method="post" action="${order.payUrl}">
        <button class="btn" type="submit">
          ${fmt(t.pay, { price: formatPrice(SHOP_PRODUCTS[order.product], ctx.locale) })}
        </button>
      </form>
      <a class="btn quiet" href="${order.cancelUrl}">${t.cancel}</a>`,
  );
}

export function notFoundPage(ctx: PageContext): Page {
  const t = stringsFor(ctx.locale).notFound;
  return notice(
    ctx,
    t.title,
    html`<p>${t.text}</p>
      <a class="btn" href="${localPath(ctx.locale, '/')}">${t.home}</a>`,
  );
}
