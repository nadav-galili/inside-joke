import type { Checkout, Payment, PaymentProvider } from './payments.ts';

export type TestPayments = PaymentProvider & {
  readonly name: 'test';
  /** The buyer pressed "pay" on the pretend page. */
  approve(checkoutId: string): void;
};

/**
 * Pretend payments, for trying the shop. No money moves. What it knows is kept in memory: a restart
 * between "pay" and the redirect that follows it only means pressing "pay" again.
 */
export function testPayments(publicUrl: string): TestPayments {
  const checkouts = new Map<string, Checkout & { amountCents: number; currency: string }>();
  const payments = new Map<string, Payment>();

  function view(checkoutId: string): Checkout {
    const checkout = checkouts.get(checkoutId);
    if (!checkout) {
      return {
        orderId: null,
        approved: false,
        payerCountries: [],
        payerRegion: null,
        payment: null,
      };
    }
    const { orderId, approved, payerCountries, payerRegion, payment } = checkout;
    return { orderId, approved, payerCountries, payerRegion, payment };
  }

  return {
    name: 'test',
    async createCheckout({ orderId, token, amountCents, currency }) {
      const checkoutId = `test-${orderId}`;
      checkouts.set(checkoutId, {
        orderId,
        approved: false,
        payerCountries: ['US'],
        payerRegion: null,
        payment: null,
        amountCents,
        currency,
      });
      return { checkoutId, checkoutUrl: `${publicUrl}/shop/test-pay/${token}` };
    },
    approve(checkoutId) {
      const checkout = checkouts.get(checkoutId);
      if (checkout) checkout.approved = true;
    },
    getCheckout: async (checkoutId) => view(checkoutId),
    async capture(checkoutId) {
      const checkout = checkouts.get(checkoutId);
      if (checkout?.approved && !checkout.payment) {
        const { amountCents, currency } = checkout;
        checkout.payment = { id: `${checkoutId}-paid`, status: 'completed', amountCents, currency };
        payments.set(checkout.payment.id, checkout.payment);
      }
      return view(checkoutId);
    },
    async getPayment(paymentId) {
      const payment = payments.get(paymentId);
      if (!payment) throw new Error('no such test payment');
      return payment;
    },
    async refund(paymentId) {
      // Unknown after a restart, which is fine: there is no money to give back.
      const payment = payments.get(paymentId);
      if (payment) payment.status = 'refunded';
    },
  };
}
