import type { ShopLocale } from '@insidejoke/shared';
import { en, type Strings } from './strings/en.ts';
import { he } from './strings/he.ts';

const STRINGS: Record<ShopLocale, Strings> = { en, he };
export const stringsFor = (locale: ShopLocale): Strings => STRINGS[locale];

/** `/league` in English, `/he/league` in Hebrew. */
export const localPath = (locale: ShopLocale, path: string) =>
  locale === 'he' ? `/he${path === '/' ? '' : path}` : path;

const USER_TEXT = new Set(['name', 'person']);

/**
 * Fills in `{name}`. A Hebrew prefix letter gets a hyphen before a name in Latin letters. With
 * `isolate`, a name sits in Unicode isolates so it can't reorder the sentence around it; leave it
 * off for titles and messages that leave the page.
 */
export function fmt(text: string, values: Record<string, string | number>, isolate = false) {
  return text.replace(/([א-ת]?)\{(\w+)\}/g, (_, before: string, key: string) => {
    const value = String(values[key] ?? '');
    const named = USER_TEXT.has(key);
    const hyphen = before && named && !/^[\u0590-\u05ff]/.test(value) ? '-' : '';
    return before + hyphen + (named && isolate ? `\u2068${value}\u2069` : value);
  });
}
