import { SHOP_LOCALES, shopLocaleSchema, type ShopLocale } from '@insidejoke/shared';
import { shopMailer, type ShopMailer } from './mails.ts';
import type { Seller } from './pages/index.ts';
import { payPalPayments, type PayPal, type PayPalConfig } from './paypal.ts';
import { testPayments, type TestPayments } from './test-pay.ts';

/** What `createApp` needs to run the shop. */
export type ShopConfig = {
  /**
   * How buyers pay: at least one. With both, pretend payments need `testCode`. PayPal under `test`
   * is its sandbox on a public server.
   */
  payments: { paypal?: PayPal | undefined; test?: TestPayments | PayPal | undefined };
  /** Opens a pretend order, for the owner. Unset only where everything is pretend (development). */
  testCode?: string | undefined;
  sendMail: ShopMailer;
  /** Opens `/shop/stats`; without it that page doesn't exist. */
  adminToken?: string | undefined;
  /** Who sells, as consumer law wants it shown. Always complete when money is real. */
  seller?: Seller | undefined;
  /** The languages the shop sells in, all of them when unset. An order keeps its own regardless. */
  locales?: readonly ShopLocale[] | undefined;
  /** Runs a job again and again, for payments nobody told us about. Unset: never. */
  schedule?: ((job: () => Promise<void>) => void) | undefined;
};

const PAYPAL_VARIABLES = [
  'PAYPAL_ENV',
  'PAYPAL_CLIENT_ID',
  'PAYPAL_CLIENT_SECRET',
  'PAYPAL_WEBHOOK_ID',
];
const SELLER_VARIABLES = [
  'SHOP_SELLER_NAME',
  'SHOP_SELLER_ID',
  'SHOP_SELLER_ADDRESS',
  'SHOP_SELLER_PHONE',
  'SHOP_SUPPORT_EMAIL',
];

/** Why the shop can't open. Caught here, never thrown at the API. */
class NotReady extends Error {}

/**
 * The shop as the environment describes it, or null when `SHOP_PAYMENTS` is unset. A shop that is
 * set up wrong stays off, with a log line saying why: it must not look open when it can't take money
 * or send links, and it must not take the app's API down with it either.
 */
export function shopFromEnv(
  env: Record<string, string | undefined>,
  publicUrl: string,
): ShopConfig | null {
  if (!env.SHOP_PAYMENTS) return null;
  try {
    return openShop(env, publicUrl);
  } catch (e) {
    if (!(e instanceof NotReady)) throw e;
    console.error(`the shop stays off: ${e.message}`);
    return null;
  }
}

function openShop(env: Record<string, string | undefined>, publicUrl: string): ShopConfig {
  const testCode = env.SHOP_TEST_CODE || undefined;
  const payments = openPayments(env, publicUrl, testCode);
  // Pretend orders make real films: on a public server they would be free to whoever finds the page.
  if (env.NODE_ENV === 'production' && !payments.paypal && !testCode) {
    throw new NotReady('pretend payments on a public server need SHOP_TEST_CODE');
  }
  if (Boolean(env.RESEND_API_KEY) !== Boolean(env.MAIL_FROM)) {
    throw new NotReady('RESEND_API_KEY and MAIL_FROM go together');
  }
  return {
    payments,
    locales: openLocales(env.SHOP_LOCALES),
    testCode,
    seller: {
      name: env.SHOP_SELLER_NAME || undefined,
      id: env.SHOP_SELLER_ID || undefined,
      address: env.SHOP_SELLER_ADDRESS || undefined,
      phone: env.SHOP_SELLER_PHONE || undefined,
      email: env.SHOP_SUPPORT_EMAIL || undefined,
    },
    sendMail: shopMailer({ apiKey: env.RESEND_API_KEY, from: env.MAIL_FROM }),
    adminToken: env.SHOP_ADMIN_TOKEN || undefined,
  };
}

/** English alone unless told otherwise: selling in Hebrew means shekel prices the owner has set. */
function openLocales(value: string | undefined): ShopLocale[] {
  const asked = (value || 'en').split(',').map((l) => l.trim());
  if (!asked.every((l) => shopLocaleSchema.safeParse(l).success)) {
    throw new NotReady(`SHOP_LOCALES must be a list of ${SHOP_LOCALES.join(', ')}`);
  }
  return SHOP_LOCALES.filter((l) => asked.includes(l));
}

function openPayments(
  env: Record<string, string | undefined>,
  publicUrl: string,
  testCode: string | undefined,
): ShopConfig['payments'] {
  if (env.SHOP_PAYMENTS === 'test') {
    // Someone who set up live payments meant to be paid.
    if (env.PAYPAL_ENV === 'live') {
      throw new NotReady('SHOP_PAYMENTS=test cannot be used with PAYPAL_ENV=live');
    }
    return { test: testPayments(publicUrl) };
  }
  if (env.SHOP_PAYMENTS !== 'paypal') throw new NotReady('SHOP_PAYMENTS must be test or paypal');

  const missing = [...PAYPAL_VARIABLES, ...SELLER_VARIABLES].filter((name) => !env[name]);
  if (missing.length > 0) throw new NotReady(`selling needs ${missing.join(', ')}`);
  const mode = env.PAYPAL_ENV;
  if (mode !== 'sandbox' && mode !== 'live') {
    throw new NotReady('PAYPAL_ENV must be sandbox or live');
  }
  const config: PayPalConfig = {
    env: mode,
    clientId: env.PAYPAL_CLIENT_ID!,
    clientSecret: env.PAYPAL_CLIENT_SECRET!,
    webhookId: env.PAYPAL_WEBHOOK_ID!,
  };
  // Sandbox money is play money. On a public server its orders are test orders in every way.
  if (mode === 'sandbox' && env.NODE_ENV === 'production') {
    return { test: payPalPayments(config, fetch, 'test') };
  }
  return {
    paypal: payPalPayments(config),
    test: testCode ? testPayments(publicUrl) : undefined,
  };
}
