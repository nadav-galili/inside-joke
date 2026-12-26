import { describe, expect, it } from 'vitest';
import { PaymentUnavailableError, type CheckoutRequest } from './payments.ts';
import { payPalPayments } from './paypal.ts';
import { fakePayPal, TEST_PAYPAL } from './test/fake-paypal.ts';

const ORDER: CheckoutRequest = {
  orderId: '0b9d3c1e-4c57-4b0e-9d0e-0d9f3f1f6a11',
  token: 'tok',
  amountCents: 1499,
  currency: 'USD',
  locale: 'he',
  description: 'Three films',
  returnUrl: 'https://shop.test/shop/return/tok',
  cancelUrl: 'https://shop.test/he/league',
};

function setup() {
  const fake = fakePayPal();
  return { fake, paypal: payPalPayments(TEST_PAYPAL, fake.send) };
}

describe('PayPal client', () => {
  it('opens a checkout with the price, our id and no shipping', async () => {
    const { fake, paypal } = setup();
    const { checkoutId, checkoutUrl } = await paypal.createCheckout(ORDER);
    expect(checkoutUrl).toBe(`https://www.sandbox.paypal.com/checkoutnow?token=${checkoutId}`);
    const [signIn, create] = fake.calls;
    expect(signIn!.headers.get('authorization')).toBe(`Basic ${btoa('client:secret')}`);
    expect(JSON.parse(create!.body)).toEqual({
      intent: 'CAPTURE',
      purchase_units: [
        {
          custom_id: ORDER.orderId,
          description: 'Three films',
          amount: { currency_code: 'USD', value: '14.99' },
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: 'Inside Joke',
            locale: 'he-IL',
            shipping_preference: 'NO_SHIPPING',
            user_action: 'PAY_NOW',
            return_url: ORDER.returnUrl,
            cancel_url: ORDER.cancelUrl,
          },
        },
      },
    });
  });

  it('signs in once and sends a different request id, 38 characters at most, per kind of call', async () => {
    const { fake, paypal } = setup();
    const { checkoutId } = await paypal.createCheckout(ORDER);
    fake.approve(checkoutId, 'us');
    const { payment, payerCountries } = await paypal.capture(checkoutId, ORDER.orderId);
    expect(payment).toMatchObject({ status: 'completed', amountCents: 1499, currency: 'USD' });
    expect(payerCountries).toEqual(['US']);
    await paypal.refund(payment!.id, ORDER.orderId);
    expect((await paypal.getPayment(payment!.id)).status).toBe('refunded');
    const ids = fake.calls.flatMap((c) => c.headers.get('paypal-request-id') ?? []);
    expect(new Set(ids).size).toBe(3);
    expect(Math.max(...ids.map((id) => id.length))).toBeLessThanOrEqual(38);
    expect(fake.callsTo(/oauth2/)).toHaveLength(1);
  });

  it('gets a fresh token when PayPal withdraws one, and gives up after that', async () => {
    const { fake, paypal } = setup();
    const { checkoutId } = await paypal.createCheckout(ORDER);
    fake.fail(/checkout\/orders/, 'before', 401);
    expect((await paypal.getCheckout(checkoutId)).orderId).toBe(ORDER.orderId);
    expect(fake.callsTo(/oauth2/)).toHaveLength(2);
    fake.fail(/checkout\/orders/, 'before', 401);
    fake.fail(/checkout\/orders/, 'before', 401);
    await expect(paypal.getCheckout(checkoutId)).rejects.toThrow(PaymentUnavailableError);
  });

  it('treats a refused card as an answer and an outage as unknown', async () => {
    const { fake, paypal } = setup();
    const { checkoutId } = await paypal.createCheckout(ORDER);
    fake.approve(checkoutId, 'US');
    fake.state.decline = true;
    expect((await paypal.capture(checkoutId, ORDER.orderId)).payment).toBeNull();
    fake.fail(/capture/, 'before');
    await expect(paypal.capture(checkoutId, ORDER.orderId)).rejects.toThrow(
      PaymentUnavailableError,
    );
    fake.fail(/capture/, 'before', 500);
    await expect(paypal.capture(checkoutId, ORDER.orderId)).rejects.toThrow(
      PaymentUnavailableError,
    );
  });

  it('aborts a call that hangs', async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const paypal = payPalPayments(TEST_PAYPAL, (async (_url: unknown, init?: RequestInit) => {
      signals.push(init?.signal);
      return Response.json({ access_token: 't', expires_in: 100, id: 'x', status: 'CREATED' });
    }) as typeof fetch);
    await paypal.getCheckout('x');
    expect(signals).toHaveLength(2);
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
  });

  it('counts a refund that already happened as done', async () => {
    const { fake, paypal } = setup();
    const { checkoutId } = await paypal.createCheckout(ORDER);
    fake.approve(checkoutId, 'US');
    const { payment } = await paypal.capture(checkoutId, ORDER.orderId);
    fake.captureOf(checkoutId).status = 'REFUNDED';
    await expect(paypal.refund(payment!.id, ORDER.orderId)).resolves.toBeUndefined();
  });

  it('sends an event back for checking byte for byte', async () => {
    const { fake, paypal } = setup();
    const headers = new Headers({
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.paypal.com/cert',
      'paypal-transmission-id': 'id',
      'paypal-transmission-sig': 'good',
      'paypal-transmission-time': 'now',
    });
    const raw = '{ "event_type" : "X",\n "resource": {"value": 1.0, "name": "\\u05d0 שלום"} }';
    expect(await paypal.verifyWebhook(headers, raw)).toBe(true);
    const sent = fake.calls.at(-1)!.body;
    expect(sent.endsWith(`,"webhook_event":${raw}}`)).toBe(true);
    expect(JSON.parse(sent)).toMatchObject({ webhook_id: 'WH-1', transmission_id: 'id' });

    headers.set('paypal-transmission-sig', 'forged');
    expect(await paypal.verifyWebhook(headers, raw)).toBe(false);
    const before = fake.calls.length;
    expect(await paypal.verifyWebhook(new Headers(), raw)).toBe(false);
    expect(fake.calls).toHaveLength(before);
  });
});
