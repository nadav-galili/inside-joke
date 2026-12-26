import type { PayPalConfig } from '../paypal.ts';

type Capture = {
  id: string;
  status: string;
  amount: { currency_code: string; value: string };
};
type FakeOrder = {
  id: string;
  status: string;
  custom_id: string;
  amount: Capture['amount'];
  country: string | undefined;
  captures: Capture[];
};
export type Call = { method: string; path: string; headers: Headers; body: string };

export const TEST_PAYPAL: PayPalConfig = {
  env: 'sandbox',
  clientId: 'client',
  clientSecret: 'secret',
  webhookId: 'WH-1',
};

/**
 * PayPal as far as the shop uses it: orders keep their state, a checkout's money is taken once, and
 * request ids replay. `fail` breaks the next calls to a path, before or after they took effect.
 */
export function fakePayPal() {
  const orders = new Map<string, FakeOrder>();
  const calls: Call[] = [];
  const replays = new Map<string, { status: number; body: unknown }>();
  const failures: { path: RegExp; when: 'before' | 'after'; error: Error | number }[] = [];
  const state = {
    /** How many times money was taken, over all orders. */
    charges: 0,
    refunds: 0,
    /** The status new captures get. */
    captureStatus: 'COMPLETED',
    decline: false,
    captureDelayMs: 0,
    /** Makes the captured amount differ from the one asked for. */
    captureAmount: undefined as string | undefined,
  };
  let next = 1;

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const refusal = (issue: string) => ({
    status: 422,
    body: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue }] },
  });
  const orderBody = (o: FakeOrder) => ({
    id: o.id,
    status: o.status,
    ...(o.status === 'PAYER_ACTION_REQUIRED'
      ? {}
      : { payer: { address: o.country ? { country_code: o.country, admin_area_1: 'CA' } : {} } }),
    purchase_units: [
      {
        custom_id: o.custom_id,
        amount: o.amount,
        ...(o.captures.length > 0 ? { payments: { captures: o.captures } } : {}),
      },
    ],
  });
  const findCapture = (id: string) =>
    [...orders.values()].flatMap((o) => o.captures).find((capture) => capture.id === id);

  async function answer({ method, path, body }: Call): Promise<{ status: number; body: unknown }> {
    if (path === '/v1/oauth2/token') {
      return { status: 200, body: { access_token: 'token-1', expires_in: 32000 } };
    }
    if (path === '/v1/notifications/verify-webhook-signature') {
      const { transmission_sig } = JSON.parse(body) as { transmission_sig: string };
      const good = transmission_sig === 'good';
      return { status: 200, body: { verification_status: good ? 'SUCCESS' : 'FAILURE' } };
    }
    if (path === '/v2/checkout/orders' && method === 'POST') {
      const { purchase_units } = JSON.parse(body) as {
        purchase_units: [{ custom_id: string; amount: Capture['amount'] }];
      };
      const id = `PP-${crypto.randomUUID()}`;
      orders.set(id, {
        id,
        status: 'PAYER_ACTION_REQUIRED',
        custom_id: purchase_units[0].custom_id,
        amount: purchase_units[0].amount,
        country: undefined,
        captures: [],
      });
      const href = `https://www.sandbox.paypal.com/checkoutnow?token=${id}`;
      return {
        status: 200,
        body: { id, status: 'PAYER_ACTION_REQUIRED', links: [{ rel: 'payer-action', href }] },
      };
    }
    const [, orderId, capturing] = /^\/v2\/checkout\/orders\/([^/]+)(\/capture)?$/.exec(path) ?? [];
    const order = orderId ? orders.get(orderId) : undefined;
    if (order && !capturing) return { status: 200, body: orderBody(order) };
    if (order) {
      if (order.captures.length > 0) return refusal('ORDER_ALREADY_CAPTURED');
      if (order.status !== 'APPROVED') return refusal('ORDER_NOT_APPROVED');
      if (state.decline) return refusal('INSTRUMENT_DECLINED');
      state.charges += 1;
      order.status = 'COMPLETED';
      order.captures.push({
        id: `CAP-${next++}-${order.id}`,
        status: state.captureStatus,
        amount: { ...order.amount, value: state.captureAmount ?? order.amount.value },
      });
      return { status: 201, body: orderBody(order) };
    }
    const [, captureId, refunding] =
      /^\/v2\/payments\/captures\/([^/]+)(\/refund)?$/.exec(path) ?? [];
    const capture = captureId ? findCapture(captureId) : undefined;
    if (capture && !refunding) return { status: 200, body: capture };
    if (capture) {
      if (capture.status === 'REFUNDED') return refusal('CAPTURE_FULLY_REFUNDED');
      state.refunds += 1;
      capture.status = 'REFUNDED';
      return { status: 201, body: { id: `REF-${next++}`, status: 'COMPLETED' } };
    }
    return { status: 404, body: { name: 'RESOURCE_NOT_FOUND' } };
  }

  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      headers: new Headers(init?.headers),
      body: String(init?.body ?? ''),
    };
    calls.push(call);
    const at = failures.findIndex((f) => f.path.test(call.path));
    const failure = at >= 0 ? failures.splice(at, 1)[0] : undefined;
    const breakIt = (error: Error | number) => {
      if (typeof error === 'number') return json(error, { name: 'INTERNAL_SERVER_ERROR' });
      throw error;
    };
    if (failure?.when === 'before') return breakIt(failure.error);

    const requestId = call.headers.get('paypal-request-id');
    const replayed = requestId ? replays.get(requestId) : undefined;
    const result = replayed ?? (await answer(call));
    if (requestId && result.status < 300) replays.set(requestId, result);
    if (call.path.endsWith('/capture') && state.captureDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.captureDelayMs));
    }
    if (failure) return breakIt(failure.error);
    return json(result.status, result.body);
  }) as typeof fetch;

  return {
    send,
    calls,
    orders,
    state,
    callsTo: (path: RegExp) => calls.filter((c) => path.test(c.path)),
    fail(path: RegExp, when: 'before' | 'after', error: Error | number = new Error('timeout')) {
      failures.push({ path, when, error });
    },
    /** The buyer presses "Pay now" at PayPal, from this country. */
    approve(checkoutId: string, country?: string) {
      const order = orders.get(checkoutId)!;
      order.status = 'APPROVED';
      order.country = country;
    },
    captureOf: (checkoutId: string) => orders.get(checkoutId)!.captures[0]!,
  };
}
export type FakePayPal = ReturnType<typeof fakePayPal>;
