import type { OrderView, ShopCurrency, ShopFilmView, ShopLocale } from '@insidejoke/shared';
import { html } from 'hono/html';

/** Rendered HTML, ready for `c.html()`. */
export type Page = ReturnType<typeof html>;

export type PageContext = {
  locale: ShopLocale;
  /** No trailing slash; for canonical links and link previews. */
  publicUrl: string;
  supportEmail: string | undefined;
  seller?: Seller | undefined;
  /** The languages the shop sells in; all of them when unset. */
  locales?: readonly ShopLocale[] | undefined;
};

/** Who sells, as consumer law wants it shown before paying. Only what is known is printed. */
export type Seller = {
  name?: string | undefined;
  /** Israeli ID or company number. */
  id?: string | undefined;
  address?: string | undefined;
  phone?: string | undefined;
  email?: string | undefined;
};

export type Receipt = {
  /** The order number the buyer can quote. */
  number: string;
  paidAt: Date;
  amountCents: number;
  currency: ShopCurrency;
};

/** Why the buyer isn't on their order page after the payment step. */
export type PaymentProblem = 'not_paid' | 'blocked_country' | 'payment_unavailable';

/** What the watch page needs; it shows ready films only. */
export type WatchView = Pick<OrderView, 'product' | 'name' | 'test'> & {
  films: Pick<ShopFilmView, 'id' | 'kind' | 'title' | 'playUrl' | 'downloadUrl'>[];
};
