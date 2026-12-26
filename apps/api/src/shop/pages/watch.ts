import { SHOP_PRODUCTS } from '@insidejoke/shared';
import { html } from 'hono/html';
import { fmt, localPath, stringsFor } from './i18n.ts';
import { layout } from './layout.ts';
import { marquee, playIcon, type SoldFilm } from './parts.ts';
import type { Page, PageContext, WatchView } from './types.ts';

/** The page everyone gets: the films, as big as the phone. Its preview shows nobody's face. */
export function watchPage({ locale, publicUrl }: PageContext, view: WatchView): Page {
  const s = stringsFor(locale);
  const t = s.watch;
  const isLeague = view.product === 'league_awards';
  const product = SHOP_PRODUCTS[view.product];
  const films = view.films.filter((f) => f.playUrl);
  const show = (f: (typeof films)[number]) => {
    const kind = s.common.films[f.kind as SoldFilm] ?? '';
    const title = f.title ?? kind;
    return html`<article class="show">
      <div class="screen">
        <video
          playsinline
          preload="metadata"
          src="${f.playUrl}#t=0.1"
          aria-label="${title}"
        ></video>
        <button type="button" class="play" aria-label="${fmt(s.common.play, { title })}">
          <span>${playIcon}</span>
        </button>
        <div class="stale" hidden>
          <p>${t.expired}</p>
          <button type="button" class="btn quiet">${t.reload}</button>
        </div>
      </div>
      <div class="caption">
        <div>
          <h2 dir="auto">${title}</h2>
          ${isLeague && f.title ? html`<p class="muted">${kind}</p>` : ''}
        </div>
        <a class="btn quiet" href="${f.downloadUrl ?? f.playUrl}">${t.download}</a>
      </div>
    </article>`;
  };
  return layout({
    locale,
    publicUrl,
    title: fmt(isLeague ? t.leagueTitle : t.birthdayTitle, { name: view.name }),
    description: t.description,
    ogImage: `og-watch${locale === 'he' ? '.he' : ''}.jpg`,
    styles: ['film.css', 'watch.css'],
    scripts: ['kit.js', 'watch.js'],
    data: { copied: t.copied },
    body: html`<main class="wrap watch">
      ${view.test ? html`<p class="test-note">${s.order.test}</p>` : ''}
      <h1 class="sr">
        ${fmt(isLeague ? t.leagueTitle : t.birthdayTitle, { name: view.name }, true)}
      </h1>
      ${marquee(
        view.name,
        html`<span class="low red">${isLeague ? t.signLeague : t.signBirthday}</span>`,
      )}
      ${films.length > 0 ? html`<div class="shows">${films.map(show)}</div>` : html`<p>${t.empty}</p>`}
      <div class="after-show">
        ${films.length > 0 ? html`<button id="share" type="button" class="btn">${t.share}</button>` : ''}
        <a class="btn quiet" href="${localPath(locale, product.path)}?from=watch">${t.make}</a>
        <p class="small muted">${t.note}</p>
      </div>
    </main>`,
  });
}
