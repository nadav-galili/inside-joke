import { orders, type Db } from '@insidejoke/db';
import { eq, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Storage } from '../storage.ts';
import type { Order } from './orders.ts';
import { PaymentUnavailableError } from './payments.ts';
import type { PayPal } from './paypal.ts';
import { recordRefund, type Settle } from './settle.ts';

const uuid = z.string().uuid();

/** The parts of an event this shop reads. The resource is an order, a capture or a refund. */
const eventSchema = z.object({
  event_type: z.string(),
  resource: z
    .object({
      id: z.string().nullish(),
      custom_id: z.string().nullish(),
      purchase_units: z.array(z.object({ custom_id: z.string().nullish() })).nullish(),
      supplementary_data: z
        .object({ related_ids: z.object({ order_id: z.string().nullish() }).nullish() })
        .nullish(),
      links: z.array(z.object({ rel: z.string(), href: z.string() })).nullish(),
    })
    .nullish(),
});
type Resource = NonNullable<z.infer<typeof eventSchema>['resource']>;

/** A refund points at the payment it gave back with its `up` link; a payment is its own id. */
function paymentIdOf(resource: Resource): string | null {
  const up = resource.links?.find((l) => l.rel === 'up')?.href;
  return /\/captures\/([^/?]+)/.exec(up ?? '')?.[1] ?? resource.id ?? null;
}

/**
 * PayPal's side of the story, for when the buyer closes the tab before coming back, a payment is
 * held for review, or money is returned outside the shop. An event only says where to look: what
 * happened is read from PayPal, so repeats and events out of order change nothing.
 *
 * A 503 makes PayPal send the event again later, for three days.
 */
export function payPalWebhook(db: Db, deps: { paypal: PayPal; settle: Settle; storage: Storage }) {
  const { paypal, settle, storage } = deps;
  const app = new Hono();

  async function findOrder(ids: {
    checkoutId?: string | null | undefined;
    paymentId?: string | null | undefined;
    orderId?: string | null | undefined;
  }): Promise<Order | undefined> {
    const matches = [
      ids.checkoutId ? eq(orders.providerOrderId, ids.checkoutId) : undefined,
      ids.paymentId ? eq(orders.providerPaymentId, ids.paymentId) : undefined,
      uuid.safeParse(ids.orderId).success ? eq(orders.id, ids.orderId!) : undefined,
    ].filter((m) => m !== undefined);
    if (matches.length === 0) return undefined;
    const [order] = await db
      .select()
      .from(orders)
      .where(or(...matches))
      .limit(1);
    return order?.provider === paypal.name ? order : undefined;
  }

  app.post('/', async (c) => {
    const raw = await c.req.text();
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return c.json({ error: 'bad_signature' }, 401);
    }
    try {
      if (!(await paypal.verifyWebhook(c.req.raw.headers, raw))) {
        return c.json({ error: 'bad_signature' }, 401);
      }
      const event = eventSchema.safeParse(json);
      const handled = event.success && event.data.resource ? event.data : null;
      const again = handled ? await handle(handled.event_type, handled.resource!) : false;
      return again ? c.json({ error: 'try_again' }, 503) : c.json({ ok: true });
    } catch (e) {
      if (!(e instanceof PaymentUnavailableError)) throw e;
      console.error(`paypal webhook: ${e.message}`);
      return c.json({ error: 'try_again' }, 503);
    }
  });

  /** Whether PayPal should send the event again. Events about anything else are simply done. */
  async function handle(type: string, resource: Resource): Promise<boolean> {
    switch (type) {
      case 'CHECKOUT.ORDER.APPROVED': {
        const order = await findOrder({
          checkoutId: resource.id,
          orderId: resource.purchase_units?.[0]?.custom_id,
        });
        return order !== undefined && (await settle(order.id)) === 'unavailable';
      }
      case 'PAYMENT.CAPTURE.COMPLETED': {
        const order = await findOrder({
          checkoutId: resource.supplementary_data?.related_ids?.order_id,
          paymentId: resource.id,
          orderId: resource.custom_id,
        });
        if (!order) return false;
        // The money is in. If reading it back says otherwise, PayPal hasn't caught up yet.
        const outcome = await settle(order.id);
        return outcome !== 'paid' && outcome !== 'refunded';
      }
      case 'PAYMENT.CAPTURE.REFUNDED':
      case 'PAYMENT.CAPTURE.REVERSED': {
        const paymentId = paymentIdOf(resource);
        const order = await findOrder({ paymentId, orderId: resource.custom_id });
        if (!order || order.status === 'refunded') return false;
        if (order.status === 'pending') {
          // Paid and returned before we recorded either: settling finds both.
          return (await settle(order.id)) === 'unavailable';
        }
        // A part given back by hand is goodwill, not the end of the order. A reversal always is.
        if (type === 'PAYMENT.CAPTURE.REFUNDED' && order.providerPaymentId) {
          const payment = await paypal.getPayment(order.providerPaymentId);
          if (payment.status !== 'refunded') return false;
        }
        await recordRefund(db, storage, order.id);
        return false;
      }
      default:
        return false;
    }
  }

  return app;
}
