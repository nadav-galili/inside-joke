import { SHOP_LOCALES, type ShopLocale } from '@insidejoke/shared';
import { Hono } from 'hono';
import { html } from 'hono/html';
import { page } from './html.ts';
import { localPath } from './shop/pages/i18n.ts';
import type { LegalContext } from './shop/pages/legal/context.ts';
import { cancelPage, supportPage } from './shop/pages/legal/help.ts';
import { privacyEn } from './shop/pages/legal/privacy.en.ts';
import { privacyHe } from './shop/pages/legal/privacy.he.ts';
import { termsEn } from './shop/pages/legal/terms.en.ts';
import { termsHe } from './shop/pages/legal/terms.he.ts';
import { sellerRows } from './shop/pages/parts.ts';
import type { Page, Seller } from './shop/pages/types.ts';

/** When the privacy policy and terms last changed. Update it with the text, in both languages. */
const UPDATED = { en: '26 December 2026', he: '26 בדצמבר 2026' };

const PAGES: {
  path: string;
  titles: Record<ShopLocale, string>;
  render: Record<ShopLocale, (ctx: LegalContext) => Page>;
}[] = [
  {
    path: '/privacy',
    titles: { en: 'Inside Joke privacy policy', he: 'Inside Joke: מדיניות פרטיות' },
    render: { en: privacyEn, he: privacyHe },
  },
  {
    path: '/terms',
    titles: { en: 'Inside Joke terms of use', he: 'Inside Joke: תנאי שימוש' },
    render: { en: termsEn, he: termsHe },
  },
  {
    path: '/support',
    titles: { en: 'Inside Joke support', he: 'Inside Joke: תמיכה' },
    render: supportPage,
  },
  {
    path: '/cancel',
    titles: { en: 'Cancel an Inside Joke order', he: 'Inside Joke: ביטול עסקה' },
    render: cancelPage,
  },
];

/**
 * The privacy policy, terms, support and how to cancel, each in English and under `/he`. App Store
 * Connect, the app's settings screen and every page of the web shop link to them.
 */
export function legalRoutes(
  supportEmail: string | undefined,
  controller: string | undefined,
  seller?: Seller | undefined,
) {
  const app = new Hono();
  const noEmail = { en: 'the support page', he: 'עמוד התמיכה' };
  for (const locale of SHOP_LOCALES) {
    const contact = supportEmail
      ? html`<a href="mailto:${supportEmail}"><bdi>${supportEmail}</bdi></a>`
      : html`${noEmail[locale]}`;
    const rows = sellerRows(seller, locale);
    const heading = { en: 'The seller', he: 'פרטי המוכר' }[locale];
    const sellerBlock =
      rows.length > 0
        ? html`<h2>${heading}</h2>
            <dl class="facts">${rows}</dl>`
        : '';
    const other: ShopLocale = locale === 'en' ? 'he' : 'en';
    const switchTo = { en: 'עברית', he: 'English' }[locale];
    for (const { path, titles, render } of PAGES) {
      const body = render[locale]({ contact, controller, sellerBlock, updated: UPDATED });
      app.get(localPath(locale, path), (c) =>
        c.html(
          page(
            titles[locale],
            html`<p>
                <a href="${localPath(other, path)}" lang="${other}" hreflang="${other}"
                  >${switchTo}</a
                >
              </p>
              ${body}`,
            locale,
          ),
        ),
      );
    }
  }
  return app;
}
