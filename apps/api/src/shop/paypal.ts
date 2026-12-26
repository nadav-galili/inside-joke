import { z } from 'zod';
import {
  PaymentUnavailableError,
  type Checkout,
  type Payment,
  type PaymentProvider,
} from './payments.ts';

export type PayPalConfig = {
  env: 'sandbox' | 'live';
  clientId: string;
  clientSecret: string;
  webhookId: string;
};

export type PayPal = PaymentProvider & {
  /** Asks PayPal whether it sent this event. `rawBody` must be exactly what arrived, and JSON. */
  verifyWebhook(headers: Headers, rawBody: string): Promise<boolean>;
};

const HOSTS = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  live: 'https://api-m.paypal.com',
} as const;

/** A buyer is waiting on the page; past this they get a "try again" rather than a spinner. */
const TIMEOUT_MS = 15_000;
/** A token is renewed this long before PayPal ends it. */
const TOKEN_MARGIN_MS = 60_000;

const moneySchema = z.object({ currency_code: z.string(), value: z.string() });
const captureSchema = z.object({ id: z.string(), status: z.string(), amount: moneySchema });
const payerSchema = z
  .object({
    address: z
      .object({ country_code: z.string().nullish(), admin_area_1: z.string().nullish() })
      .nullish(),
  })
  .nullish();
const orderSchema = z.object({
  id: z.string(),
  status: z.string(),
  payer: payerSchema,
  payment_source: z.object({ paypal: payerSchema }).nullish(),
  purchase_units: z
    .array(
      z.object({
        custom_id: z.string().nullish(),
        payments: z.object({ captures: z.array(captureSchema).nullish() }).nullish(),
      }),
    )
    .nullish(),
});
const linksSchema = z.object({
  id: z.string(),
  links: z.array(z.object({ rel: z.string(), href: z.string() })),
});
const errorSchema = z.object({
  name: z.string().nullish(),
  details: z.array(z.object({ issue: z.string().nullish() })).nullish(),
});

/** PayPal said no and why, unlike a timeout or an outage. */
class PayPalRefusal extends PaymentUnavailableError {
  readonly status: number;
  readonly issues: string[];
  constructor(what: string, status: number, issues: string[]) {
    super(`paypal ${what}: ${status} ${issues.join(', ')}`);
    this.status = status;
    this.issues = issues;
  }
}

/** The buyer's bank said no, or they have something left to do at PayPal: nothing was taken. */
const NOT_TAKEN = new Set([
  'INSTRUMENT_DECLINED',
  'PAYER_ACTION_REQUIRED',
  'ORDER_NOT_APPROVED',
  'TRANSACTION_REFUSED',
  'PAYER_CANNOT_PAY',
  'PAYER_ACCOUNT_LOCKED_OR_CLOSED',
  'PAYER_ACCOUNT_RESTRICTED',
]);

const LOCALES = { en: 'en-US', he: 'he-IL' } as const;

const toValue = (cents: number) => (cents / 100).toFixed(2);

function toPayment(capture: z.infer<typeof captureSchema>): Payment {
  const status = {
    COMPLETED: 'completed',
    // A part given back by hand is goodwill; the order stands.
    PARTIALLY_REFUNDED: 'completed',
    PENDING: 'pending',
    REFUNDED: 'refunded',
  }[capture.status] as Payment['status'] | undefined;
  return {
    id: capture.id,
    status: status ?? 'declined',
    amountCents: Math.round(Number(capture.amount.value) * 100),
    currency: capture.amount.currency_code,
  };
}

/** The payment that decides: a declined try can sit beside the one that went through. */
const BEST_FIRST: Payment['status'][] = ['completed', 'refunded', 'pending', 'declined'];

function toCheckout(order: z.infer<typeof orderSchema>): Checkout {
  const units = order.purchase_units ?? [];
  const payments = units.flatMap((u) => u.payments?.captures ?? []).map(toPayment);
  payments.sort((a, b) => BEST_FIRST.indexOf(a.status) - BEST_FIRST.indexOf(b.status));
  const addresses = [order.payer?.address, order.payment_source?.paypal?.address];
  const countries = addresses.map((a) => a?.country_code);
  return {
    orderId: units[0]?.custom_id ?? null,
    approved: order.status === 'APPROVED',
    payerCountries: [...new Set(countries.flatMap((c) => (c ? [c.toUpperCase()] : [])))],
    payerRegion: addresses.map((a) => a?.admin_area_1).find(Boolean) ?? null,
    payment: payments[0] ?? null,
  };
}

/** PayPal Orders v2 over plain fetch. */
export function payPalPayments(
  config: PayPalConfig,
  send: typeof fetch = fetch,
  /** What its orders are recorded as: `test` when the money is play money. */
  name: PaymentProvider['name'] = 'paypal',
): PayPal {
  const base = HOSTS[config.env];
  let token: { value: string; expiresAt: number } | null = null;

  async function call(url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
    try {
      const res = await send(`${base}${url}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      const text = await res.text();
      return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
    } catch (e) {
      // A timeout, a dropped connection, or an error page instead of JSON.
      throw new PaymentUnavailableError(`paypal unreachable: ${(e as Error).name}`);
    }
  }

  async function accessToken(): Promise<string> {
    if (token && token.expiresAt > Date.now()) return token.value;
    const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
    const { status, body } = await call('/v1/oauth2/token', {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    });
    const parsed = z.object({ access_token: z.string(), expires_in: z.number() }).safeParse(body);
    if (status !== 200 || !parsed.success) {
      throw new PaymentUnavailableError(`paypal sign-in failed: ${status}`);
    }
    const { access_token: value, expires_in } = parsed.data;
    token = { value, expiresAt: Date.now() + expires_in * 1000 - TOKEN_MARGIN_MS };
    return value;
  }

  async function request<T extends z.ZodTypeAny>(
    what: string,
    schema: T,
    url: string,
    /** `body` is JSON already, because a webhook's must go back byte for byte. */
    post?: { body: string; requestId?: string },
  ): Promise<z.output<T>> {
    const attempt = async () =>
      call(url, {
        method: post ? 'POST' : 'GET',
        headers: {
          authorization: `Bearer ${await accessToken()}`,
          'content-type': 'application/json',
          prefer: 'return=representation',
          ...(post?.requestId ? { 'paypal-request-id': post.requestId } : {}),
        },
        ...(post ? { body: post.body } : {}),
      });
    let { status, body } = await attempt();
    if (status === 401) {
      // The token was withdrawn early; one fresh one, then it is a real refusal.
      token = null;
      ({ status, body } = await attempt());
    }
    if (status < 200 || status >= 300) {
      const error = errorSchema.safeParse(body).data;
      const issues = (error?.details ?? []).flatMap((d) => (d.issue ? [d.issue] : []));
      throw new PayPalRefusal(
        what,
        status,
        issues.length > 0 ? issues : [error?.name ?? 'unknown'],
      );
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new PaymentUnavailableError(`paypal ${what}: unexpected answer`);
    return parsed.data as z.output<T>;
  }

  const orderUrl = (id: string) => `/v2/checkout/orders/${encodeURIComponent(id)}`;
  const paymentUrl = (id: string) => `/v2/payments/captures/${encodeURIComponent(id)}`;
  const getCheckout = async (checkoutId: string) =>
    toCheckout(await request('get order', orderSchema, orderUrl(checkoutId)));

  // Request ids make a repeat return the first call's result. They differ per kind of call and
  // PayPal takes 38 characters at most: one letter, a dash and our order's uuid.
  return {
    name,

    async createCheckout(order) {
      const created = await request('create order', linksSchema, '/v2/checkout/orders', {
        requestId: `o-${order.orderId}`,
        body: JSON.stringify({
          intent: 'CAPTURE',
          purchase_units: [
            {
              custom_id: order.orderId,
              description: order.description,
              amount: { currency_code: order.currency, value: toValue(order.amountCents) },
            },
          ],
          payment_source: {
            paypal: {
              experience_context: {
                brand_name: 'Inside Joke',
                locale: LOCALES[order.locale],
                shipping_preference: 'NO_SHIPPING',
                user_action: 'PAY_NOW',
                return_url: order.returnUrl,
                cancel_url: order.cancelUrl,
              },
            },
          },
        }),
      });
      // PayPal's docs: the link's name depends on how the order was made, so take either.
      const link = created.links.find((l) => l.rel === 'payer-action' || l.rel === 'approve');
      if (!link) throw new PaymentUnavailableError('paypal create order: no approval link');
      return { checkoutId: created.id, checkoutUrl: link.href };
    },

    getCheckout,

    async capture(checkoutId, orderId) {
      try {
        const captured = await request('capture', orderSchema, `${orderUrl(checkoutId)}/capture`, {
          requestId: `c-${orderId}`,
          body: '{}',
        });
        return toCheckout(captured);
      } catch (e) {
        if (e instanceof PayPalRefusal && e.issues.some((issue) => NOT_TAKEN.has(issue))) {
          return { orderId, approved: false, payerCountries: [], payerRegion: null, payment: null };
        }
        throw e;
      }
    },

    getPayment: async (paymentId) =>
      toPayment(await request('get payment', captureSchema, paymentUrl(paymentId))),

    async refund(paymentId, orderId) {
      try {
        const { status } = await request(
          'refund',
          z.object({ status: z.string() }),
          `${paymentUrl(paymentId)}/refund`,
          { requestId: `r-${orderId}`, body: '{}' },
        );
        // PENDING is on its way to the buyer.
        if (status !== 'COMPLETED' && status !== 'PENDING') {
          throw new PaymentUnavailableError(`paypal refund: ${status}`);
        }
      } catch (e) {
        // Given back already, by an earlier try whose answer was lost or by hand.
        if (e instanceof PayPalRefusal && e.issues.includes('CAPTURE_FULLY_REFUNDED')) return;
        throw e;
      }
    },

    async verifyWebhook(headers, rawBody) {
      const fields = {
        auth_algo: headers.get('paypal-auth-algo'),
        cert_url: headers.get('paypal-cert-url'),
        transmission_id: headers.get('paypal-transmission-id'),
        transmission_sig: headers.get('paypal-transmission-sig'),
        transmission_time: headers.get('paypal-transmission-time'),
      };
      if (Object.values(fields).some((v) => !v)) return false;
      // The signature covers the exact bytes, so the event goes back as text: parsing and
      // rewriting it can break the check.
      const known = JSON.stringify({ ...fields, webhook_id: config.webhookId }).slice(0, -1);
      try {
        const { verification_status } = await request(
          'verify webhook',
          z.object({ verification_status: z.string() }),
          '/v1/notifications/verify-webhook-signature',
          { body: `${known},"webhook_event":${rawBody}}` },
        );
        return verification_status === 'SUCCESS';
      } catch (e) {
        // PayPal couldn't even read the headers: a forgery. 401, 403 and 429 are about us.
        if (e instanceof PayPalRefusal && (e.status === 400 || e.status === 422)) return false;
        throw e;
      }
    },
  };
}
