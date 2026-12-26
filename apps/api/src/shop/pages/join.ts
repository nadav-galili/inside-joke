import {
  AI_CONSENT_VERSION,
  AI_PROVIDERS,
  FACE_CONSENT_TEXT,
  FACE_CONSENT_TEXT_HE,
  FACE_CONSENT_VERSION,
  FACE_CONSENT_VERSION_HE,
  MAX_DISPLAY_NAME,
  type ShopLocale,
  type ShopProductId,
} from '@insidejoke/shared';
import { html } from 'hono/html';
import { fmt, localPath, stringsFor } from './i18n.ts';
import { layout } from './layout.ts';
import { marquee } from './parts.ts';
import type { Page } from './types.ts';

/** The order an invite belongs to: whose film it is, and in which language to say so. */
export type InviteOrder = { locale: ShopLocale; name: string; product: ShopProductId };

const consent = {
  en: { text: FACE_CONSENT_TEXT, version: FACE_CONSENT_VERSION },
  he: { text: FACE_CONSENT_TEXT_HE, version: FACE_CONSENT_VERSION_HE },
};

/** The two ways to add a selfie. Shared with the app's invites. */
export const photoInputs = (words: { take: string; choose: string }): Page =>
  html`<label class="btn">
      ${words.take}
      <input id="camera" class="sr" type="file" accept="image/*" capture="user" />
    </label>
    <label class="btn quiet">
      ${words.choose}
      <input id="library" class="sr" type="file" accept="image/*" />
    </label>`;

/**
 * The invite page of a shop order. Whoever opens it got a link from a chat and has every reason to
 * be careful, so what happens to the photo comes before the photo.
 */
export function joinPage(publicUrl: string, code: string, order: InviteOrder): Page {
  const { locale, name } = order;
  const t = stringsFor(locale).join;
  const words = order.product === 'league_awards' ? t.league : t.birthday;
  const legal = stringsFor(locale).common;
  return layout({
    locale,
    publicUrl,
    title: fmt(words.title, { name }),
    description: words.description,
    ogImage: `og-join${locale === 'he' ? '.he' : ''}.jpg`,
    styles: ['join.css'],
    scripts: ['kit.js', 'join.js'],
    data: {
      code,
      consentTextVersion: consent[locale].version,
      aiConsentVersion: AI_CONSENT_VERSION,
      errors: t.errors,
      going: t.going,
      copied: t.done.copied,
    },
    body: html`<main class="wrap narrow join">
      <div class="before">
        ${marquee(name, html`<span class="low red">${t.sign}</span>`)}
        <h1>${fmt(words.h1, { name }, true)}</h1>
        <p>${fmt(words.lede, { name }, true)}</p>
        <section class="trust">
          <h2 class="h3">${t.factsTitle}</h2>
          <ul>
            ${t.facts.map((fact) => html`<li>${fact}</li>`)}
          </ul>
        </section>
      </div>
      <form id="f" novalidate>
        <div>
          <label class="field" for="name">${t.name}</label>
          <input
            id="name"
            type="text"
            dir="auto"
            maxlength="${MAX_DISPLAY_NAME}"
            autocomplete="given-name"
            required
          />
        </div>
        <div role="group" aria-labelledby="photo-label">
          <span id="photo-label" class="field">${t.photo}</span>
          <div class="photo">
            <div class="shot">
              <span id="hint">${t.photoHint}</span>
              <img id="preview" hidden alt="${t.previewAlt}" />
            </div>
            <div class="pick">${photoInputs(t)}</div>
          </div>
        </div>
        <div class="agree">
          <label class="check">
            <input id="face" type="checkbox" required /> <span>${consent[locale].text}</span>
          </label>
          <label class="check">
            <input id="ai" type="checkbox" required />
            <span
              >${t.agreeAi}
              <ul>
                ${AI_PROVIDERS.map(
                  (p, i) =>
                    html`<li>
                      ${fmt(t.gets, { provider: p.name, receives: t.receives[i] || p.receives })}
                    </li>`,
                )}
              </ul></span
            >
          </label>
          <label class="check">
            <input id="adult" type="checkbox" required /> <span>${t.adult}</span>
          </label>
        </div>
        <p id="err" class="error" role="alert"></p>
        <button id="go" class="btn" type="submit">${t.go}</button>
        <p class="small muted">
          <a href="${localPath(locale, '/privacy')}" target="_blank">${legal.privacy}</a> ·
          <a href="${localPath(locale, '/terms')}" target="_blank">${legal.terms}</a>
        </p>
      </form>
      <div id="done" hidden tabindex="-1">
        ${marquee(t.done.sign, '', { id: 'done-sign' })}
        <h1>${t.done.h1}</h1>
        <p>${t.done.text}</p>
        <section class="keep">
          <h2 class="h3">${t.done.keepTitle}</h2>
          <p>${t.done.keep}</p>
          <a id="manage" dir="ltr" href="#"></a>
          <button id="copy" type="button" class="btn quiet">${t.done.copy}</button>
        </section>
        <p><a href="${localPath(locale, '/')}?from=invite">${t.done.make}</a></p>
      </div>
    </main>`,
  });
}

/** An invite that leads nowhere: a wrong link, or an order that was cancelled. */
export function inviteNotFoundPage(locale: ShopLocale): Page {
  const t = stringsFor(locale).join;
  return layout({
    locale,
    title: t.notFound,
    body: html`<main class="wrap narrow message">
      <h1>${t.notFound}</h1>
      <p>${t.notFoundText}</p>
    </main>`,
  });
}

/** A cast member's private page: remove the face, or any film it is in. */
export function managePage(
  order: InviteOrder,
  token: string,
  person: { displayName: string; hasFace: boolean },
  films: { id: string; title: string | null; createdAt: Date }[],
): Page {
  const { locale, name } = order;
  const t = stringsFor(locale).join.manage;
  const date = new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-US', {
    dateStyle: 'medium',
  });
  return layout({
    locale,
    title: t.title,
    styles: ['join.css'],
    body: html`<main class="wrap narrow manage">
      ${marquee(name, '')}
      ${
        person.hasFace
          ? html`<h1 class="message-title">
                ${fmt(t.h1, { person: person.displayName, name }, true)}
              </h1>
              <p>${t.text}</p>
              <form method="post" action="/m/${token}/remove">
                <button type="submit" class="btn quiet">${t.remove}</button>
              </form>
              <p class="small muted">${t.removeNote}</p>`
          : html`<h1 class="message-title">${t.removed}</h1>
              <p>${fmt(t.removedText, { name }, true)}</p>`
      }
      ${
        films.length > 0
          ? html`<h2>${t.videos}</h2>
              <p class="muted">${t.videosText}</p>
              <ul class="mine">
                ${films.map(
                  (f) =>
                    html`<li>
                      <b dir="auto">${f.title ?? t.untitled}</b>
                      <span class="muted">${date.format(f.createdAt)}</span>
                      <form method="post" action="/m/${token}/videos/${f.id}/remove">
                        <button type="submit" class="btn quiet">${t.removeVideo}</button>
                      </form>
                    </li>`,
                )}
              </ul>`
          : ''
      }
    </main>`,
  });
}
