import { SHOP_PRODUCTS, type ShopProductId } from '@insidejoke/shared';
import { html } from 'hono/html';
import { localPath, stringsFor } from './i18n.ts';
import { layout } from './layout.ts';
import { faqList, marquee, ogImageOf, price, sampleFilm, type SoldFilm } from './parts.ts';
import type { Page, PageContext } from './types.ts';

export function homePage({ locale, publicUrl, locales }: PageContext): Page {
  const s = stringsFor(locale);
  const t = s.home;
  const screen = (id: ShopProductId, words: typeof t.league, film: SoldFilm, eager: boolean) =>
    html`<div class="screening">
      ${sampleFilm(locale, film, { eager })}
      <h2 class="h3">${words.name}</h2>
      <p class="small muted">${words.what}</p>
      <a class="btn" href="${localPath(locale, SHOP_PRODUCTS[id].path)}" data-keep-from>
        <span>${words.cta}<br />${price(id, locale)}</span>
      </a>
    </div>`;
  return layout({
    locale,
    publicUrl,
    locales,
    path: '/',
    title: t.title,
    description: t.description,
    ogImage: ogImageOf('league_awards', locale),
    styles: ['film.css', 'home.css'],
    scripts: ['kit.js', 'reel.js'],
    body: html`<main class="wrap">
      <div class="hero">
        <div class="hero-words">
          ${marquee(t.signBottom, html`<span class="low red">${t.signTop}</span>`)}
          <h1>${t.h1}</h1>
          <p class="lede">${t.lede}</p>
        </div>
        <div class="screens" data-reel>
          ${screen('league_awards', t.league, 'champion', true)}
          ${screen('birthday_film', t.birthday, 'birthday', false)}
        </div>
      </div>
      <p class="small muted samples-note">${t.samplesNote}</p>

      <section class="more">
        <div>
          <h2>${t.packTitle}</h2>
          <p>${t.packText}</p>
        </div>
        <div class="two" data-reel>
          ${sampleFilm(locale, 'loser')} ${sampleFilm(locale, 'worst_trade')}
        </div>
      </section>

      <section class="how">
        <h2>${t.howTitle}</h2>
        <ol class="steps">
          ${t.how.map(
            ([head, text]) =>
              html`<li>
                <h3>${head}</h3>
                <p>${text}</p>
              </li>`,
          )}
        </ol>
      </section>

      <section id="questions" class="questions">
        <h2>${t.faqTitle}</h2>
        ${faqList(Object.values(s.faq))}
      </section>
    </main>`,
  });
}
