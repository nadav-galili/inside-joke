import {
  formatPrice,
  SHOP_PRODUCTS,
  type FilmKind,
  type ShopLocale,
  type ShopProductId,
} from '@insidejoke/shared';
import { html, raw } from 'hono/html';
import { assetUrl, hasAsset } from './assets.ts';
import { fmt, stringsFor } from './i18n.ts';
import type { Page, Seller } from './types.ts';

export type SoldFilm = Exclude<FilmKind, 'chat'>;

const icon = (paths: string) =>
  raw(
    `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`,
  );
export const playIcon = icon('<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>');
const speaker = '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5z" fill="currentColor"/>';
const soundOffIcon = icon(`${speaker}<path d="m16 9.5 5 5m0-5-5 5"/>`);
const soundOnIcon = icon(
  `${speaker}<path d="M15.5 9a4.2 4.2 0 0 1 0 6m2.6-8.6a8 8 0 0 1 0 11.2"/>`,
);

/** How many letters a line of the sign must fit; the type shrinks to match. */
export const signSize = (text: string) => `--n:${Math.max(6, [...text].length)}`;

/** The cinema sign. `top` is the big line, `low` the smaller one under it. */
export const marquee = (top: string, low: Page | string, options: { id?: string } = {}): Page =>
  html`<div class="marquee">
    <div class="sign">
      <span dir="auto" id="${options.id ?? 'sign-name'}" style="${signSize(top)}">${top}</span>
      ${low}
    </div>
  </div>`;

/** `$14.99` or `₪49`, left to right whatever surrounds it. */
export const price = (id: ShopProductId, locale: ShopLocale): Page =>
  html`<span class="ltr">${formatPrice(SHOP_PRODUCTS[id], locale)}</span>`;

/** The seller's details that are known, as rows of a `dl`; nothing for the rest. */
export function sellerRows(seller: Seller | undefined, locale: ShopLocale): Page[] {
  const labels = stringsFor(locale).common.seller;
  return (['name', 'id', 'address', 'phone', 'email'] as const)
    .filter((key) => seller?.[key])
    .map(
      (key) =>
        html`<div>
          <dt>${labels[key]}</dt>
          <dd><bdi>${seller![key]}</bdi></dd>
        </div>`,
    );
}

const fileOf = (kind: SoldFilm) => kind.replace('_', '-');

/** A sample film, with the subtitles of the page's language. */
export function sampleFilm(
  locale: ShopLocale,
  kind: SoldFilm,
  o: { lead?: boolean; eager?: boolean; tag?: boolean } = {},
): Page {
  const s = stringsFor(locale).common;
  const file = fileOf(kind);
  const own = `${file}.${locale}.mp4`;
  const title = s.films[kind];
  return html`<figure class="film ${o.lead ? 'lead' : ''}" data-film>
    <video
      muted
      playsinline
      preload="${o.eager ? 'metadata' : 'none'}"
      poster="${assetUrl(`${file}.jpg`)}"
      src="${assetUrl(hasAsset(own) ? own : `${file}.mp4`)}"
    ></video>
    ${o.tag ? html`<span class="tag">${title}</span>` : ''}
    <button
      type="button"
      class="play"
      aria-label="${fmt(s.play, { title })}"
      data-play="${fmt(s.play, { title })}"
      data-pause="${fmt(s.pause, { title })}"
    >
      <span>${playIcon}</span>
    </button>
    <button type="button" class="sound" aria-pressed="false">
      <span class="off">${soundOffIcon}</span><span class="on">${soundOnIcon}</span>
      <span class="word">${s.soundOff}</span>
    </button>
  </figure>`;
}

export const ogImageOf = (product: ShopProductId, locale: ShopLocale) =>
  `og-${product === 'league_awards' ? 'league' : 'birthday'}${locale === 'he' ? '.he' : ''}.jpg`;

/** Questions that open in place. */
export const faqList = (items: readonly (readonly string[])[]): Page =>
  html`<div class="faq">
    ${items.map(
      ([q, a]) =>
        html`<details>
          <summary>${q}</summary>
          <p>${a}</p>
        </details>`,
    )}
  </div>`;
