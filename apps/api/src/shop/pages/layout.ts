import type { ShopLocale } from '@insidejoke/shared';
import { html, raw } from 'hono/html';
import { assetUrl, inlineAssets } from './assets.ts';
import { localPath, stringsFor } from './i18n.ts';
import type { Page } from './types.ts';

export type Layout = {
  locale: ShopLocale;
  title: string;
  description?: string;
  /** The page's English path, when it has a twin in the other language and may be indexed. */
  path?: string;
  /** The languages the page exists in; both when unset. */
  locales?: readonly ShopLocale[] | undefined;
  /** Absolute, for link previews. */
  publicUrl?: string;
  ogImage?: string;
  styles?: string[];
  scripts?: string[];
  /** What the scripts need, as JSON. */
  data?: unknown;
  /** Where this same page is in the other language, for pages without a `path`. */
  otherHref?: string;
  body: Page;
};

/** JSON that can sit inside a script element, whatever text is in it. */
export const safeJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/** The frame of every shop page: no cookies, no third parties, everything it needs inside. */
export function layout(o: Layout): Page {
  const { locale, publicUrl = '' } = o;
  const s = stringsFor(locale).common;
  const other: ShopLocale = locale === 'he' ? 'en' : 'he';
  const url = (l: ShopLocale) => `${publicUrl}${localPath(l, o.path ?? '/')}`;
  const hasTwin = !o.locales || o.locales.includes(other);
  const switchTo = o.path ? hasTwin && localPath(other, o.path) : o.otherHref;
  return html`<!doctype html>
    <html lang="${locale}" dir="${locale === 'he' ? 'rtl' : 'ltr'}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content="#1a0e16" />
        <title>${o.title}</title>
        ${o.description ? html`<meta name="description" content="${o.description}" />` : ''}
        ${
          o.path
            ? html`<link rel="canonical" href="${url(locale)}" /> ${
                  hasTwin
                    ? html`<link rel="alternate" hreflang="en" href="${url('en')}" />
                        <link rel="alternate" hreflang="he" href="${url('he')}" />`
                    : ''
                }`
            : html`<meta name="robots" content="noindex" />`
        }
        <meta property="og:site_name" content="Inside Joke" />
        <meta property="og:type" content="website" />
        <meta property="og:title" content="${o.title}" />
        ${o.description ? html`<meta property="og:description" content="${o.description}" />` : ''}
        ${
          o.ogImage && publicUrl
            ? html`<meta property="og:image" content="${publicUrl}${assetUrl(o.ogImage)}" />
                <meta property="og:image:width" content="1200" />
                <meta property="og:image:height" content="630" />
                <meta name="twitter:card" content="summary_large_image" />`
            : ''
        }
        <link rel="icon" type="image/png" href="${assetUrl('logo.png')}" />
        <style>
          ${raw(inlineAssets(['base.css', 'marquee.css', ...(o.styles ?? [])]))}
        </style>
      </head>
      <body>
        <header class="wrap top">
          <a class="brand" href="${localPath(locale, '/')}" aria-label="${s.home}" dir="ltr">
            <img src="${assetUrl('logo.png')}" alt="" width="34" height="34" />Inside Joke
          </a>
          ${
            switchTo
              ? html`<a
                  class="lang"
                  href="${switchTo}"
                  hreflang="${other}"
                  lang="${other}"
                  data-keep-from
                  >${s.otherLanguage}</a
                >`
              : ''
          }
        </header>
        ${o.body}
        <footer class="foot">
          <div class="wrap">
            <p>${s.footer}</p>
            <nav>
              <a class="cancel" href="${localPath(locale, '/cancel')}">${s.cancel}</a>
              <a href="${localPath(locale, '/privacy')}">${s.privacy}</a>
              <a href="${localPath(locale, '/terms')}">${s.terms}</a>
              <a href="${localPath(locale, '/support')}">${s.support}</a>
            </nav>
          </div>
        </footer>
        ${
          o.data === undefined
            ? ''
            : html`<script type="application/json" id="page-data">
                ${raw(safeJson(o.data))}
              </script>`
        }
        ${
          o.scripts
            ? html`<script type="module">
                ${raw(inlineAssets(o.scripts))};
              </script>`
            : ''
        }
      </body>
    </html>`;
}
