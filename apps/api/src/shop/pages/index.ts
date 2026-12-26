import type { OrderView, ShopFilmView, ShopLocale, ShopProductId } from '@insidejoke/shared';
import { html } from 'hono/html';

/** Rendered HTML, ready for `c.html()`. */
export type Page = ReturnType<typeof html>;

export type PageContext = {
  locale: ShopLocale;
  /** No trailing slash; for canonical links and link previews. */
  publicUrl: string;
  supportEmail: string | undefined;
};

/** Why the buyer isn't on their order page after the payment step. */
export type PaymentProblem = 'not_paid' | 'blocked_country' | 'payment_unavailable';

/** What the watch page needs; it shows ready films only. */
export type WatchView = Pick<OrderView, 'product' | 'name' | 'test'> & {
  films: Pick<ShopFilmView, 'id' | 'kind' | 'title' | 'playUrl' | 'downloadUrl'>[];
};

const todo = (name: string): Page => html`<!doctype html><title>${name}</title>${name}`;

export const homePage = (_ctx: PageContext): Page => todo('home');
export const productPage = (_ctx: PageContext, _product: ShopProductId, _from?: string): Page =>
  todo('product');
/** The page loads the order from `/shop/api/orders/:token` and polls it. */
export const orderPage = (_ctx: PageContext, _token: string, _view: OrderView): Page =>
  todo('order');
export const watchPage = (_ctx: PageContext, _view: WatchView): Page => todo('watch');
export const paymentProblemPage = (
  _ctx: PageContext,
  _problem: PaymentProblem,
  _product: ShopProductId,
): Page => todo('problem');
/** The pretend checkout: posts to `payUrl` or goes back to `cancelUrl`. */
export const testPayPage = (
  _ctx: PageContext,
  _order: { name: string; product: ShopProductId; payUrl: string; cancelUrl: string },
): Page => todo('test pay');
export const notFoundPage = (_ctx: PageContext): Page => todo('not found');
