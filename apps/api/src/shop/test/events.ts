import type { TestShop } from './kit.ts';

export const SIGNED = {
  'paypal-auth-algo': 'SHA256withRSA',
  'paypal-cert-url': 'https://api.paypal.com/cert',
  'paypal-transmission-id': 'id',
  'paypal-transmission-sig': 'good',
  'paypal-transmission-time': 'now',
};

/** PayPal's events about a shop's orders, and a buyer ready to come back from paying. */
export function payPalEvents(shop: TestShop) {
  const event = (type: string, resource: unknown, headers: Record<string, string> = SIGNED) =>
    shop.call('POST', '/webhooks/paypal', { event_type: type, resource }, headers);
  return {
    event,
    approved: (checkoutId: string) =>
      event('CHECKOUT.ORDER.APPROVED', { id: checkoutId, status: 'APPROVED' }),
    captured: (checkoutId: string) =>
      event('PAYMENT.CAPTURE.COMPLETED', {
        id: shop.paypal.captureOf(checkoutId).id,
        supplementary_data: { related_ids: { order_id: checkoutId } },
      }),
    refunded: (paymentId: string, type = 'PAYMENT.CAPTURE.REFUNDED') =>
      event(type, {
        id: 'REF-1',
        links: [
          { rel: 'self', href: 'https://api.paypal.com/v2/payments/refunds/REF-1' },
          { rel: 'up', href: `https://api.paypal.com/v2/payments/captures/${paymentId}` },
        ],
      }),
    /** The buyer lands on the return page. */
    back: (token: string) => shop.call('GET', `/shop/return/${token}?token=PP&PayerID=X`),
    async approvedOrder(overrides: Record<string, unknown> = {}) {
      const name = `League ${crypto.randomUUID()}`;
      const opened = await shop.openOrder({ name, ...overrides });
      const checkoutId = opened.order.providerOrderId!;
      shop.paypal.approve(checkoutId, 'US');
      return { ...opened, checkoutId, name };
    },
  };
}
