import { groups, orders, users, type Db } from '@insidejoke/db';
import { BLOCKED_COUNTRIES } from '@insidejoke/shared';
import * as Sentry from '@sentry/node';
import { and, eq } from 'drizzle-orm';
import { newInviteCode } from '../groups.ts';
import type { Storage } from '../storage.ts';
import { lockOrder, removeFiles, takeAwayContent, type Order, type Tx } from './orders.ts';
import {
  PaymentUnavailableError,
  type Checkout,
  type Payment,
  type PaymentProvider,
  type Providers,
} from './payments.ts';

/**
 * Where an order's payment stands:
 * - `paid`, `refunded`: as on the order.
 * - `not_paid`: nothing was taken.
 * - `blocked_country`: approved from somewhere we don't sell to; nothing was taken.
 * - `held`: the provider is reviewing the payment. Paid once its event says so.
 * - `unavailable`: the provider can't tell us now. Ask again; it is safe to.
 */
export type SettleOutcome =
  'paid' | 'refunded' | 'not_paid' | 'blocked_country' | 'held' | 'unavailable';

export type SettleDeps = {
  db: Db;
  providers: Providers;
  /** Runs once per order, after its payment is saved. Must not throw. */
  onPaid: (order: Order) => void;
};

export type Settle = (orderId: string) => Promise<SettleOutcome>;

/**
 * Turns an approved checkout into a paid order, once. The buyer's return and the provider's events
 * both end up here, in any order and any number of times.
 *
 * Three things keep it to one charge and one order:
 * - An order has one checkout, and the provider takes a checkout's money at most once however often
 *   it is asked. So no database lock is held while we wait on the network.
 * - What happened is read back from the provider, never assumed. If the money was taken and our
 *   write failed, the next call finds the payment and only the write is left to do.
 * - The write locks the order's row and does nothing unless it is still `pending`.
 */
export function createSettle(deps: SettleDeps): Settle {
  // The return page and the webhook usually arrive together: let the second wait for the first
  // rather than race it to the provider. Only a courtesy; the points above hold without it.
  const inFlight = new Map<string, Promise<SettleOutcome>>();
  return (orderId) => {
    const running = inFlight.get(orderId);
    if (running) return running;
    const started = settleOnce(deps, orderId).finally(() => inFlight.delete(orderId));
    inFlight.set(orderId, started);
    return started;
  };
}

async function settleOnce(deps: SettleDeps, orderId: string): Promise<SettleOutcome> {
  const { db, providers } = deps;
  const read = async () => (await db.select().from(orders).where(eq(orders.id, orderId)))[0];
  const order = await read();
  if (!order) return 'not_paid';
  if (order.status !== 'pending') return order.status;
  const provider = providers[order.provider];
  // An order opened while the shop used another provider can't be asked about here.
  if (!order.providerOrderId || !provider) return 'not_paid';

  try {
    let checkout = await provider.getCheckout(order.providerOrderId);
    if (needsCapture(checkout)) {
      if (!isOurs(checkout, order)) return 'unavailable';
      if (!(await isSoldTo(db, order, checkout.payerCountries))) return 'blocked_country';
      const { payerCountries, payerRegion } = checkout;
      // The answer to a capture can leave the payer out; the approval had them.
      checkout = { ...(await captureOnce(provider, order)), payerCountries, payerRegion };
    }
    const { payment } = checkout;
    if (!payment || payment.status === 'declined') return 'not_paid';
    if (!isOurs(checkout, order)) return 'unavailable';
    if (payment.status === 'pending') {
      // On record, so the sweep of checkouts nobody paid for leaves this order alone.
      await db
        .update(orders)
        .set({ providerPaymentId: payment.id })
        .where(and(eq(orders.id, order.id), eq(orders.status, 'pending')));
      return 'held';
    }
    return await recordPayment(deps, order, payment, checkout);
  } catch (e) {
    if (!(e instanceof PaymentUnavailableError)) throw e;
    console.error(`payment of order ${order.id}: ${e.message}`);
    // Another process may have finished it while this one failed.
    const now = await read();
    return now && now.status !== 'pending' ? now.status : 'unavailable';
  }
}

const needsCapture = ({ approved, payment }: Checkout) =>
  approved && (!payment || payment.status === 'declined');

/** The checkout names our order, and any payment on it is for exactly the order's price. */
function isOurs(checkout: Checkout, order: Order): boolean {
  const { payment } = checkout;
  const ok =
    checkout.orderId === order.id &&
    (!payment ||
      (payment.amountCents === order.amountCents && payment.currency === order.currency));
  if (!ok) {
    // Money may be sitting on a payment we won't honour: someone has to look.
    console.error(`payment of order ${order.id} doesn't match the order`);
    Sentry.captureMessage('shop payment mismatch', {
      level: 'error',
      extra: { orderId: order.id, paymentId: payment?.id },
    });
  }
  return ok;
}

/** Whether we sell to the payer. No country is a no: we couldn't show we had checked. */
async function isSoldTo(db: Db, order: Order, countries: string[]): Promise<boolean> {
  const blocked = countries.find((c) => BLOCKED_COUNTRIES.has(c));
  if (countries.length > 0 && !blocked) return true;
  if (blocked) {
    await db.update(orders).set({ payerCountry: blocked }).where(eq(orders.id, order.id));
  }
  return false;
}

async function captureOnce(provider: PaymentProvider, order: Order): Promise<Checkout> {
  const checkoutId = order.providerOrderId!;
  try {
    return await provider.capture(checkoutId, order.id);
  } catch (e) {
    if (!(e instanceof PaymentUnavailableError)) throw e;
    // The answer got lost, or another process captured first. The provider knows which.
    const checkout = await provider.getCheckout(checkoutId);
    if (!checkout.payment) throw e;
    return checkout;
  }
}

/** Saves the payment and gives the buyer their group; the first caller wins, the rest read. */
async function recordPayment(
  { db, onPaid }: SettleDeps,
  { id }: Order,
  payment: Payment,
  { payerCountries, payerRegion }: Checkout,
): Promise<SettleOutcome> {
  const result = await db.transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    if (order.status !== 'pending') return { status: order.status, paid: null };
    const [saved] = await tx
      .update(orders)
      .set({
        status: 'paid',
        paidAt: new Date(),
        providerPaymentId: payment.id,
        payerCountry: payerCountries[0] ?? null,
        payerRegion,
      })
      .where(eq(orders.id, id))
      .returning();
    if (payment.status === 'refunded') {
      // Given back before we had even recorded it, so there is nothing to hand over.
      await markRefunded(tx, saved!);
      return { status: 'refunded' as const, paid: null };
    }
    const [user] = await tx
      .insert(users)
      .values({ clerkUserId: `web:${id}` })
      .returning();
    const [group] = await tx
      .insert(groups)
      .values({ ownerId: user!.id, name: order.name, inviteCode: newInviteCode() })
      .returning();
    const [paid] = await tx
      .update(orders)
      .set({ userId: user!.id, groupId: group!.id })
      .where(eq(orders.id, id))
      .returning();
    return { status: 'paid' as const, paid: paid! };
  });
  if (result.paid) onPaid(result.paid);
  return result.status;
}

/** Inside a transaction that holds the order's row. Returns the files to remove after it. */
export async function markRefunded(tx: Tx, order: Order): Promise<string[]> {
  await tx
    .update(orders)
    .set({ status: 'refunded', refundedAt: new Date() })
    .where(eq(orders.id, order.id));
  return takeAwayContent(tx, order);
}

/** The provider says the money went back, whoever sent it: the films and selfies go too. */
export async function recordRefund(db: Db, storage: Storage, orderId: string): Promise<void> {
  const files = await db.transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    // Our own refund route got here first, or the event is a repeat.
    return order.status === 'paid' ? markRefunded(tx, order) : [];
  });
  await removeFiles(storage, files);
}
