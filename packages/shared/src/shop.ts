import { z } from 'zod';
import {
  MAX_CAST,
  MIN_CAST,
  videoStyleSchema,
  type Script,
  type VideoStatus,
  type VideoStyle,
} from './video.ts';
import { AI_CONSENT_VERSION } from './api.ts';

/** The languages of the web shop. Hebrew pages are right to left. */
export const SHOP_LOCALES = ['en', 'he'] as const;
export const shopLocaleSchema = z.enum(SHOP_LOCALES);
export type ShopLocale = z.infer<typeof shopLocaleSchema>;

/**
 * What a film is about. `chat` is the app's film from a pasted chat; the rest are sold in the shop
 * and each has its own brief for the script writer.
 */
export const FILM_KINDS = ['chat', 'champion', 'loser', 'worst_trade', 'birthday'] as const;
export const filmKindSchema = z.enum(FILM_KINDS);
export type FilmKind = z.infer<typeof filmKindSchema>;

/** A film is one or more 15-second takes joined together. */
export const MAX_SCENES = 3;

export const SHOP_PRODUCT_IDS = ['league_awards', 'birthday_film'] as const;
export const shopProductSchema = z.enum(SHOP_PRODUCT_IDS);
export type ShopProductId = z.infer<typeof shopProductSchema>;

export type ShopProduct = {
  id: ShopProductId;
  /** The page it is sold on: `/league`, and `/he/league` in Hebrew. */
  path: string;
  /** The English shop's price, in cents. */
  priceCents: number;
  currency: 'USD';
  /**
   * The Hebrew shop's price, in agorot, VAT included. Israeli law lets a shop show a consumer only
   * the full price, and only in shekels.
   */
  ilsAgorot: number;
  /** The films in one order, in the order they are shown. */
  films: { kind: FilmKind; scenes: number; defaultStyle: VideoStyle }[];
};

export const SHOP_PRODUCTS: Record<ShopProductId, ShopProduct> = {
  league_awards: {
    id: 'league_awards',
    path: '/league',
    priceCents: 1499,
    currency: 'USD',
    ilsAgorot: 4900,
    films: [
      { kind: 'champion', scenes: 1, defaultStyle: 'action_trailer_80s' },
      { kind: 'loser', scenes: 1, defaultStyle: 'nature_documentary' },
      { kind: 'worst_trade', scenes: 1, defaultStyle: 'telenovela' },
    ],
  },
  birthday_film: {
    id: 'birthday_film',
    path: '/birthday',
    priceCents: 4900,
    currency: 'USD',
    ilsAgorot: 15900,
    films: [{ kind: 'birthday', scenes: 3, defaultStyle: 'nature_documentary' }],
  },
};

export type ShopCurrency = 'USD' | 'ILS';

/** What an order from this language's shop costs: the amount to charge, in hundredths. */
export function priceIn(
  product: Pick<ShopProduct, 'priceCents' | 'ilsAgorot'>,
  locale: ShopLocale,
): { cents: number; currency: ShopCurrency } {
  return locale === 'he'
    ? { cents: product.ilsAgorot, currency: 'ILS' }
    : { cents: product.priceCents, currency: 'USD' };
}

/** `$14.99`, `$49`, `₪159`. */
export function formatPrice(
  product: Pick<ShopProduct, 'priceCents' | 'ilsAgorot'>,
  locale: ShopLocale = 'en',
): string {
  const { cents, currency } = priceIn(product, locale);
  const amount = cents / 100;
  return `${currency === 'ILS' ? '₪' : '$'}${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

/**
 * No sales in the EU, the EEA or the UK yet (build brief). The payer's country, as the payment
 * provider reports it, is checked before any money is taken.
 */
export const BLOCKED_COUNTRIES: ReadonlySet<string> = new Set(
  (
    'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE ' +
    'IS LI NO GB ' +
    // Parts of the EU that have a country code of their own.
    'GP MQ GF RE YT MF AX'
  ).split(' '),
);

export const MAX_ORDER_NAME = 60;
/** What the buyer tells us for one film. */
export const MAX_FILM_TEXT = 2000;
/** Script jobs one order may run in all, first tries and rewrites together. */
export const MAX_ORDER_SCRIPTS = 15;
/** How often each film of an order may be filmed: failures and take-downs, not taste. */
export const MAX_FILMINGS_PER_KIND = 3;
/** The selfies of a web order are deleted this long after its films are delivered. */
export const SHOP_SELFIE_DAYS = 30;

export const ORDER_STATUSES = ['pending', 'paid', 'refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const createOrderSchema = z.object({
  product: shopProductSchema,
  locale: shopLocaleSchema,
  /** The league's name, or the birthday person's. */
  name: z.string().trim().min(1).max(MAX_ORDER_NAME),
  email: z.string().trim().toLowerCase().email().max(254),
  /** The buyer is 18 or older and accepts the terms. */
  adult: z.literal(true),
  terms: z.literal(true),
  /** The `?from=` of the link they came by, to see which posts and messages sell. */
  source: z
    .string()
    .regex(/^[a-z0-9_-]{1,40}$/)
    .optional()
    .catch(undefined),
});
export type CreateOrder = z.infer<typeof createOrderSchema>;

export const filmRequestSchema = z.object({
  kind: filmKindSchema.exclude(['chat']),
  style: videoStyleSchema,
  text: z.string().trim().min(1).max(MAX_FILM_TEXT),
  castMemberIds: z
    .array(z.string().uuid())
    .min(MIN_CAST)
    .max(MAX_CAST)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'the same person twice' }),
  /**
   * Who the film is about: the award's winner, or the birthday person. Must be in the cast. Null
   * for an award whose winner added no selfie: the cast then presents it in their absence. A
   * birthday film always needs its star.
   */
  starMemberId: z.string().uuid().nullable(),
});
export type FilmRequest = z.infer<typeof filmRequestSchema>;

export const writeScriptsSchema = z.object({
  films: z.array(filmRequestSchema).min(1).max(3),
  /** The buyer agreed that this text goes to the AI providers named beside the button. */
  aiConsentVersion: z.literal(AI_CONSENT_VERSION),
});

export type ShopFilmView = {
  id: string;
  kind: FilmKind;
  style: VideoStyle;
  scenes: number;
  /** `draft` while the script is being written; `deleted` once someone in it took it down. */
  status: VideoStatus;
  title: string | null;
  script: Script | null;
  cast: { memberId: string; displayName: string; isStar: boolean }[];
  /** Short-lived links, once the film is ready. */
  playUrl: string | null;
  downloadUrl: string | null;
  canRewrite: boolean;
};

export type OrderView = {
  product: ShopProductId;
  locale: ShopLocale;
  status: OrderStatus;
  name: string;
  /** Paid with the pretend payment page: no money moved. */
  test: boolean;
  inviteUrl: string | null;
  /** The page to send to everyone, once a film is ready. */
  watchUrl: string | null;
  /** Only people with an active selfie can be cast. */
  members: { id: string; displayName: string; hasFace: boolean }[];
  /** The newest film of each kind the buyer has asked for; kinds not started are absent. */
  films: ShopFilmView[];
  canRefund: boolean;
};
