import { orders, type Db } from '@insidejoke/db';
import {
  createOrderSchema,
  priceIn,
  SHOP_LOCALES,
  SHOP_PRODUCTS,
  type ShopCurrency,
  type ShopLocale,
  type ShopProductId,
} from '@insidejoke/shared';
import * as Sentry from '@sentry/node';
import { eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { clientIp, rateLimit, tooMany } from '../limits.ts';
import type { Storage } from '../storage.ts';
import {
  createLinkGuard,
  createTestCodeCheck,
  DEFAULT_SHOP_RATE_LIMITS,
  readBody,
  type OrderVariables,
  type ShopRateLimits,
} from './access.ts';
import { assetRoutes } from './assets.ts';
import type { ShopConfig } from './config.ts';
import { createShopCounter, isVisit, sourceOf, type ShopEvent } from './counts.ts';
import { filmRoutes } from './films.ts';
import { orderMail } from './mails.ts';
import {
  currentFilms,
  filmLinks,
  isDeleted,
  isFilming,
  isRefundable,
  lockOrder,
  orderNumber,
  orderView,
  removeFiles,
  takeAwayContent,
  type Order,
} from './orders.ts';
import {
  homePage,
  notFoundPage,
  orderPage,
  paymentProblemPage,
  productPage,
  testPayPage,
  watchPage,
  type PageContext,
  type PaymentProblem,
} from './pages/index.ts';
import { PaymentUnavailableError, type PaymentProvider } from './payments.ts';
import { loggable, newToken, sameSecret } from './secrets.ts';
import { createSettle, markRefunded } from './settle.ts';
import { settleMissed } from './settle-missed.ts';
import { shopStats } from './stats.ts';
import { payPalWebhook } from './webhook.ts';

export type ShopDeps = ShopConfig & {
  storage: Storage;
  /** Where the shop is reached from outside. No trailing slash. */
  publicUrl: string;
  supportEmail: string | undefined;
  rateLimits?: Partial<ShopRateLimits> | undefined;
  /** For tests; the real one ships with the API. */
  assetsDir?: string | undefined;
};

/** `testCode` is the owner's; the shared schema is what buyers send. */
const newOrderSchema = createOrderSchema.extend({ testCode: z.string().max(200).optional() });

const prefix = (locale: ShopLocale) => (locale === 'en' ? '' : `/${locale}`);

const DESCRIPTIONS: Record<ShopProductId, Record<ShopLocale, string>> = {
  league_awards: { en: 'League Awards: 3 short films', he: 'פרסי הליגה: 3 סרטונים קצרים' },
  birthday_film: { en: 'Birthday film', he: 'סרט יום הולדת' },
};

export function shopRoutes(db: Db, deps: ShopDeps) {
  const { payments, storage, publicUrl } = deps;
  const locales = deps.locales ?? SHOP_LOCALES;
  const limits = { ...DEFAULT_SHOP_RATE_LIMITS, ...deps.rateLimits };
  const app = new Hono<{ Variables: OrderVariables }>();
  const count = createShopCounter(db);
  const countSale = (what: 'checkout' | 'paid', order: Order) => {
    const event: ShopEvent = `${order.provider === 'test' ? 'test_' : ''}${what}:${order.product}`;
    return count(event, order.source);
  };

  const settle = createSettle({
    db,
    providers: payments,
    onPaid: (order) => {
      // Not waited for: the buyer is on their way to the order page, which has the same link.
      void countSale('paid', order);
      const mail = orderMail(order, publicUrl);
      if (mail) {
        void deps.sendMail(mail).catch((e: unknown) => {
          // The buyer may have closed the page, and then this link was the only way back.
          console.error(`email of order ${order.id} failed`, loggable(e));
          Sentry.captureMessage('order email failed', {
            level: 'error',
            extra: { orderId: order.id },
          });
        });
      }
    },
  });

  deps.schedule?.(() => settleMissed(db, settle));

  app.onError((err, c) => {
    const safe = loggable(err);
    console.error(safe);
    Sentry.captureException(safe);
    return c.json({ error: 'internal' }, 500);
  });

  const pageContext = (locale: ShopLocale): PageContext => ({
    locale,
    publicUrl,
    supportEmail: deps.seller?.email ?? deps.supportEmail,
    seller: deps.seller,
    locales,
  });
  /** No order says which language to use here, so the browser does. */
  const guessLocale = (c: Context): ShopLocale =>
    /^\s*(he|iw)\b/i.test(c.req.header('accept-language') ?? '') ? 'he' : 'en';
  /** Pages behind a secret link: not in search results, not kept by the browser or a proxy. */
  const secretPage = (c: Context) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
  };

  /** The owner's code, for a pretend order on a shop that is open to everyone. */
  const checkTestCode = createTestCodeCheck(deps.testCode, limits.wrongTestCode);

  // Shop pages.
  const perPage = rateLimit(limits.page, clientIp);
  for (const locale of SHOP_LOCALES.filter((l) => !locales.includes(l))) {
    // A language we don't sell in: its links still lead to the shop.
    for (const path of ['', ...Object.values(SHOP_PRODUCTS).map((p) => p.path)]) {
      app.get(`${prefix(locale)}${path}` || '/', perPage, (c) =>
        c.redirect(`${prefix(locales[0]!)}${path || '/'}${new URL(c.req.url).search}`, 302),
      );
    }
  }
  for (const locale of locales) {
    app.get(prefix(locale) || '/', perPage, async (c) => {
      if (isVisit(c)) await count('view:home', sourceOf(c.req.query('from')));
      return c.html(homePage(pageContext(locale)));
    });
    for (const product of Object.values(SHOP_PRODUCTS)) {
      app.get(`${prefix(locale)}${product.path}`, perPage, async (c) => {
        const from = sourceOf(c.req.query('from'));
        const code = c.req.query('test');
        if (code) {
          // The owner trying the shop, not a visitor. A wrong code gets the page everyone gets.
          secretPage(c);
          const right = checkTestCode(c, code) === null;
          const test = right ? { code } : undefined;
          return c.html(productPage(pageContext(locale), product.id, undefined, test));
        }
        if (isVisit(c)) await count(`view:${product.id}`, from);
        return c.html(productPage(pageContext(locale), product.id, from));
      });
    }
  }
  app.use('/shop/assets/*', rateLimit(limits.asset, clientIp));
  app.route('/shop/assets', assetRoutes(deps.assetsDir));

  app.get('/shop/stats', perPage, async (c) => {
    if (!deps.adminToken) return c.json({ error: 'not_found' }, 404);
    if (!sameSecret(c.req.header('authorization') ?? '', `Bearer ${deps.adminToken}`)) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    c.header('Cache-Control', 'private, no-store');
    return c.json(await shopStats(db));
  });

  /** Opens an order and its checkout. The price is the shop's, never the browser's. */
  app.post('/shop/api/orders', rateLimit(limits.createOrder, clientIp), async (c) => {
    const body = await readBody(c, newOrderSchema);
    if (!body || !locales.includes(body.locale)) return c.json({ error: 'invalid_body' }, 400);
    let provider: PaymentProvider | undefined = payments.paypal;
    if (body.testCode && deps.testCode) {
      const checked = checkTestCode(c, body.testCode);
      if (typeof checked === 'number') return tooMany(c, checked);
      if (checked === 'wrong') return c.json({ error: 'bad_test_code' }, 403);
      provider = payments.test;
    } else if (!deps.testCode) {
      provider ??= payments.test;
    }
    // Everything here is pretend, and only for whoever has the code.
    if (!provider) return c.json({ error: 'test_code_required' }, 403);
    // Pretend orders stay out of what each link sold.
    const source = provider.name === 'test' ? undefined : body.source;
    const product = SHOP_PRODUCTS[body.product];
    const { cents, currency } = priceIn(product, body.locale);
    const [order] = await db
      .insert(orders)
      .values({
        token: newToken(),
        watchToken: newToken(),
        product: product.id,
        locale: body.locale,
        name: body.name,
        email: body.email,
        amountCents: cents,
        currency,
        provider: provider.name,
        source: source ?? null,
      })
      .returning();
    const { id, token, locale } = order!;
    // Someone who backs out and tries again still came by the same link.
    const from = source ? `?from=${source}` : '';
    try {
      const { checkoutId, checkoutUrl } = await provider.createCheckout({
        orderId: id,
        token,
        amountCents: cents,
        currency,
        locale,
        description: `${DESCRIPTIONS[product.id][locale]} (${orderNumber(id)})`,
        returnUrl: `${publicUrl}/shop/return/${token}`,
        cancelUrl: `${publicUrl}${prefix(locale)}${product.path}${from}`,
      });
      await db.update(orders).set({ providerOrderId: checkoutId }).where(eq(orders.id, id));
      await countSale('checkout', order!);
      return c.json({ orderToken: token, checkoutUrl }, 201);
    } catch (e) {
      if (!(e instanceof PaymentUnavailableError)) throw e;
      console.error(`checkout for order ${id}: ${e.message}`);
      // Nobody has a link to it, so it can never be paid: don't keep the name and email.
      await db.delete(orders).where(eq(orders.id, id));
      return c.json({ error: 'payment_unavailable' }, 502);
    }
  });

  // Everything below is reached with a secret from a link.
  const linkGuard = createLinkGuard(limits);
  const pageNotFound = (c: Context) => {
    secretPage(c);
    return c.html(notFoundPage(pageContext(guessLocale(c))), 404);
  };
  const byToken = async (token: string) => {
    const [order] = await db.select().from(orders).where(eq(orders.token, token));
    return order && !isDeleted(order) ? order : undefined;
  };
  const byWatchToken = async (token: string) => {
    const [order] = await db.select().from(orders).where(eq(orders.watchToken, token));
    return order?.status === 'paid' && !isDeleted(order) ? order : undefined;
  };
  const buyerPage = linkGuard('token', byToken, pageNotFound);

  const problem = (c: Context, order: Order, what: PaymentProblem) => {
    const status = { not_paid: 402, blocked_country: 403, payment_unavailable: 503 } as const;
    return c.html(paymentProblemPage(pageContext(order.locale), what, order.product), status[what]);
  };

  app.get('/shop/return/:token', buyerPage, async (c) => {
    secretPage(c);
    const order = c.get('order');
    switch (await settle(order.id)) {
      case 'paid':
      case 'refunded':
      case 'held':
        // A payment under review lands there too: the page says so and opens up once it clears.
        return c.redirect(`/o/${order.token}`, 303);
      case 'blocked_country':
        return problem(c, order, 'blocked_country');
      case 'unavailable':
        return problem(c, order, 'payment_unavailable');
      case 'not_paid':
        return problem(c, order, 'not_paid');
    }
  });

  // PayPal's sandbox can stand in for either; the pretend page is only for payments without it.
  const { test } = payments;
  const pretend = test && 'approve' in test ? test : undefined;
  const paypal = payments.paypal ?? (test && 'verifyWebhook' in test ? test : undefined);
  if (pretend) {
    const byTestToken = async (token: string) => {
      const order = await byToken(token);
      return order?.provider === 'test' ? order : undefined;
    };
    const testBuyer = linkGuard('token', byTestToken, pageNotFound);
    app.get('/shop/test-pay/:token', testBuyer, (c) => {
      secretPage(c);
      const { token, name, product, locale } = c.get('order');
      return c.html(
        testPayPage(pageContext(locale), {
          name,
          product,
          payUrl: `/shop/test-pay/${token}`,
          cancelUrl: `${prefix(locale)}${SHOP_PRODUCTS[product].path}`,
        }),
      );
    });
    app.post('/shop/test-pay/:token', testBuyer, (c) => {
      const { token, providerOrderId } = c.get('order');
      if (providerOrderId) pretend.approve(providerOrderId);
      return c.redirect(`/shop/return/${token}`, 303);
    });
  }
  if (paypal) {
    app.use('/webhooks/paypal', rateLimit(limits.webhook, clientIp));
    app.route('/webhooks/paypal', payPalWebhook(db, { paypal, settle, storage }));
  }

  app.get('/o/:token', buyerPage, async (c) => {
    secretPage(c);
    const order = c.get('order');
    const view = await orderView(db, deps, order.id);
    const receipt = order.paidAt
      ? {
          number: orderNumber(order.id),
          paidAt: order.paidAt,
          amountCents: order.amountCents,
          currency: order.currency as ShopCurrency,
        }
      : undefined;
    return c.html(orderPage(pageContext(order.locale), order.token, view, receipt));
  });

  /** For friends: the finished films and nothing else about the order. */
  app.get('/w/:token', linkGuard('token', byWatchToken, pageNotFound), async (c) => {
    secretPage(c);
    const order = c.get('order');
    const ready = (await currentFilms(db, order)).filter((f) => f.status === 'ready' && f.r2Key);
    const films = await Promise.all(
      ready.map(async (film) => ({
        id: film.id,
        kind: film.kind,
        title: film.script?.title ?? null,
        ...(await filmLinks(storage, film)),
      })),
    );
    const { product, name, locale } = order;
    const view = { product, name, test: order.provider === 'test', films };
    return c.html(watchPage(pageContext(locale), view));
  });

  const api = new Hono<{ Variables: OrderVariables }>();
  api.use(async (c, next) => {
    secretPage(c);
    await next();
  });

  api.get('/', async (c) => c.json(await orderView(db, deps, c.get('order').id)));

  /**
   * The buyer changes their mind before filming. The order stays locked while the provider answers,
   * so filming can't start on money that is on its way back; if we stop halfway, the provider's own
   * event finishes the job.
   */
  api.post('/refund', async (c) => {
    const { id } = c.get('order');
    try {
      const result = await db.transaction(async (tx) => {
        const order = await lockOrder(tx, id);
        if (order.status !== 'paid') return { error: 'not_paid' } as const;
        if (!(await isRefundable(tx, order))) {
          return { error: 'not_refundable' } as const;
        }
        const provider = payments[order.provider];
        if (provider) {
          await provider.refund(order.providerPaymentId!, order.id);
        } else if (order.provider !== 'test') {
          throw new PaymentUnavailableError(`paid with ${order.provider}`);
        }
        return { files: await markRefunded(tx, order) };
      });
      if ('error' in result) return c.json({ error: result.error }, 409);
      await removeFiles(storage, result.files);
    } catch (e) {
      if (!(e instanceof PaymentUnavailableError)) throw e;
      console.error(`refund of order ${id}: ${e.message}`);
      return c.json({ error: 'payment_unavailable' }, 502);
    }
    return c.json(await orderView(db, deps, id));
  });

  /** Erases the order's people, faces, films and email. What was sold, and for how much, stays. */
  api.delete('/', async (c) => {
    const { id } = c.get('order');
    const result = await db.transaction(async (tx) => {
      const order = await lockOrder(tx, id);
      if (isFilming(await currentFilms(tx, order))) return { error: 'filming' } as const;
      // Money on its way in would land on an order nobody can reach any more.
      if (order.status === 'pending' && order.providerPaymentId) {
        return { error: 'payment_pending' } as const;
      }
      const keys = await takeAwayContent(tx, order);
      await tx.update(orders).set({ email: null }).where(eq(orders.id, id));
      return { keys };
    });
    if ('error' in result) return c.json({ error: result.error }, 409);
    await removeFiles(storage, result.keys);
    return c.json({ ok: true });
  });

  api.route('/', filmRoutes(db, deps));

  app.use(
    '/shop/api/orders/:token/*',
    linkGuard('token', byToken, (c) => c.json({ error: 'not_found' }, 404)),
  );
  app.route('/shop/api/orders/:token', api);
  return app;
}
