import { formatPrice, MAX_ORDER_NAME, SHOP_PRODUCTS, type ShopProductId } from '@insidejoke/shared';
import { html } from 'hono/html';
import { fmt, localPath, stringsFor } from './i18n.ts';
import { layout } from './layout.ts';
import { faqList, marquee, ogImageOf, price, sampleFilm, sellerRows } from './parts.ts';
import type { Page, PageContext } from './types.ts';

/**
 * One job: from the link in the chat to the payment, in as few taps as the law allows.
 * `test` is set for a visitor who came with the owner's code: their order pays with pretend money.
 */
export function productPage(
  ctx: PageContext,
  product: ShopProductId,
  from?: string,
  test?: { code: string } | undefined,
): Page {
  const { locale, publicUrl } = ctx;
  const s = stringsFor(locale);
  const t = s.product;
  const isLeague = product === 'league_awards';
  const p = isLeague ? t.league : t.birthday;
  const cost = formatPrice(SHOP_PRODUCTS[product], locale);
  const terms = localPath(locale, '/terms');
  const questions = isLeague
    ? [s.faq.who, s.faq.absent, s.faq.refunds, s.faq.photos, s.faq.language]
    : [s.faq.who, s.faq.refunds, s.faq.photos, s.faq.real, s.faq.language];
  return layout({
    locale,
    publicUrl,
    locales: ctx.locales,
    path: SHOP_PRODUCTS[product].path,
    title: fmt(p.title, { price: cost }),
    description: p.description,
    ogImage: ogImageOf(product, locale),
    styles: ['film.css', 'product.css'],
    scripts: ['kit.js', 'reel.js', 'product.js'],
    data: {
      product,
      locale,
      from: from && /^[a-z0-9_-]{1,40}$/.test(from) ? from : null,
      testCode: test?.code ?? null,
      signName: p.signName,
      paying: t.paying,
      errors: t.errors,
    },
    body: html`<main class="wrap">
      ${test ? html`<p class="test-note">${t.testNote}</p>` : ''}
      <div class="buy ${isLeague ? '' : 'single'}">
        <div class="buy-sign">
          ${marquee(
            p.signName,
            html`<span class="low">${p.signSuffix}</span>
              <span class="low red split"
                ><span>${p.signCount}</span> ${price(product, locale)}</span
              >`,
          )}
        </div>
        <div class="buy-films">
          ${
            isLeague
              ? html`<div class="trio" data-reel data-swap>
                  ${sampleFilm(locale, 'champion', { lead: true, eager: true, tag: true })}
                  ${sampleFilm(locale, 'loser', { tag: true })}
                  ${sampleFilm(locale, 'worst_trade', { tag: true })}
                </div>`
              : html`<div class="solo" data-reel>
                  ${sampleFilm(locale, 'birthday', { eager: true })}
                </div>`
          }
          <p class="small muted samples-note">${s.common.samples}</p>
        </div>
        <div class="buy-form">
          <div class="words">
            <h1>${p.h1}</h1>
            <p>${p.text}</p>
          </div>
          <form id="order" novalidate>
            <div>
              <label class="field" for="name">${p.nameLabel}</label>
              <input
                id="name"
                name="name"
                type="text"
                dir="auto"
                maxlength="${MAX_ORDER_NAME}"
                placeholder="${p.namePlaceholder}"
                autocomplete="off"
                enterkeyhint="next"
                required
                ${p.note ? html`aria-describedby="name-note"` : ''}
              />
              ${p.note ? html`<p id="name-note" class="small muted hint">${p.note}</p>` : ''}
            </div>
            <div>
              <label class="field" for="email">${t.emailLabel}</label>
              <input
                id="email"
                name="email"
                type="email"
                dir="ltr"
                maxlength="254"
                autocomplete="email"
                autocapitalize="off"
                spellcheck="false"
                enterkeyhint="done"
                required
                aria-describedby="email-note"
              />
              <p id="email-note" class="small muted hint">${t.emailHint}</p>
            </div>
            <dl class="facts" aria-label="${t.factsTitle}">
              <div>
                <dt>${t.facts.price}</dt>
                <dd>${fmt(t.facts.priceText, { price: cost })}</dd>
              </div>
              <div>
                <dt>${t.facts.delivery}</dt>
                <dd>${p.delivery}</dd>
              </div>
              <div>
                <dt>${t.facts.refund}</dt>
                <dd>${t.facts.refundText}</dd>
              </div>
              ${sellerRows(ctx.seller, locale)}
            </dl>
            <label class="check" for="agree">
              <input id="agree" name="agree" type="checkbox" required />
              <span
                >${t.agree}
                <a href="${terms}" target="_blank" rel="noopener">${t.agreeTerms}</a></span
              >
            </label>
            <p id="problem" class="error" role="alert"></p>
            <button id="pay" class="btn" type="submit">${fmt(t.pay, { price: cost })}</button>
            <noscript><p class="error">${t.noscript}</p></noscript>
            <p class="small muted">${t.underPay}</p>
          </form>
        </div>
      </div>

      <p class="to-form" id="to-form">
        <a class="btn" href="#order"
          >${isLeague ? s.home.league.cta : s.home.birthday.cta} · ${price(product, locale)}</a
        >
      </p>

      <section class="after">
        <h2>${t.nextTitle}</h2>
        <ol class="steps">
          ${t.next.map((step) => html`<li><p>${step}</p></li>`)}
        </ol>
      </section>
      <section class="after">
        ${faqList(questions)}
        <p>
          <a class="more-link" href="${localPath(locale, '/')}#questions">${t.moreQuestions}</a>
        </p>
      </section>
    </main>`,
  });
}
