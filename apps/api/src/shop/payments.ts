import type { ShopLocale } from '@insidejoke/shared';

/** What a provider needs to open a checkout for one order. */
export type CheckoutRequest = {
  /** Our order id. The provider keeps it on the payment, so an event can be traced back. */
  orderId: string;
  /** The order's secret token, for providers whose pages live on this site. */
  token: string;
  amountCents: number;
  currency: string;
  locale: ShopLocale;
  /** What the buyer sees on the payment page. */
  description: string;
  returnUrl: string;
  cancelUrl: string;
};

export type Payment = {
  id: string;
  /** `pending` is held by the provider (a review, an eCheck): not money yet. */
  status: 'completed' | 'pending' | 'refunded' | 'declined';
  amountCents: number;
  currency: string;
};

/** A checkout as the provider sees it right now. */
export type Checkout = {
  /** The order id we gave it. */
  orderId: string | null;
  /** The buyer said yes and nothing is taken yet. */
  approved: boolean;
  /** Every country the provider reports for the payer; empty when it reports none. */
  payerCountries: string[];
  /** The payer's state, when the provider tells it. */
  payerRegion: string | null;
  payment: Payment | null;
};

export interface PaymentProvider {
  readonly name: 'paypal' | 'test';
  createCheckout(request: CheckoutRequest): Promise<{ checkoutId: string; checkoutUrl: string }>;
  getCheckout(checkoutId: string): Promise<Checkout>;
  /**
   * Takes the money of an approved checkout. Calling it again for the same order never takes it
   * twice. A refused card is an answer, not an error: the checkout comes back without a payment.
   */
  capture(checkoutId: string, orderId: string): Promise<Checkout>;
  getPayment(paymentId: string): Promise<Payment>;
  /** Gives all of a payment back. Calling it again for the same order changes nothing. */
  refund(paymentId: string, orderId: string): Promise<void>;
}

/** The providers in use, by the name an order keeps. Real ones and pretend ones can sit together. */
export type Providers = { [name in PaymentProvider['name']]?: PaymentProvider | undefined };

/**
 * The provider didn't answer, or not with anything usable. What it did is unknown, so the caller
 * must ask again rather than assume.
 */
export class PaymentUnavailableError extends Error {
  override name = 'PaymentUnavailableError';
}
