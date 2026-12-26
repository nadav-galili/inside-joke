import { resendMailer, type Mail } from '@insidejoke/shared';
import { orderNumber, type Order } from './orders.ts';

/** Rejects when an email was lost, so someone can be told. Without mail set up it does nothing. */
export type ShopMailer = (mail: Mail) => Promise<void>;

/** The shared mailer swallows failures; this one listens in on its request to tell them apart. */
export function shopMailer(
  config: { apiKey: string | undefined; from: string | undefined },
  send: typeof fetch = fetch,
): ShopMailer {
  return async (mail) => {
    let lost: string | null = null;
    const watched: typeof fetch = async (input, init) => {
      try {
        const res = await send(input, { ...init, signal: AbortSignal.timeout(MAIL_TIMEOUT_MS) });
        if (!res.ok) lost = `status ${res.status}`;
        return res;
      } catch (e) {
        lost = e instanceof Error ? e.message : 'unknown';
        throw e;
      }
    };
    await resendMailer(config, watched)(mail);
    if (lost) throw new Error(`email not sent: ${lost}`);
  };
}
const MAIL_TIMEOUT_MS = 15_000;

/** The email with the order link: with no account, losing the link would lose the order. */
export function orderMail(order: Order, publicUrl: string): Mail | null {
  if (!order.email) return null;
  const link = `${publicUrl}/o/${order.token}`;
  // The name goes in the subject line, so it stays on one line.
  const name = order.name.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  const number = orderNumber(order.id);
  const paid = `${order.currency === 'ILS' ? '₪' : '$'}${(order.amountCents / 100).toFixed(2)}`;
  const day = (order.paidAt ?? new Date()).toISOString().slice(0, 10);
  if (order.locale === 'he') {
    return {
      to: order.email,
      subject: `ההזמנה שלכם ב-Inside Joke: ${name}`,
      text: [
        'תודה! התשלום התקבל.',
        `זה הקישור להזמנה שלכם. ממנו מזמינים את החברים, מאשרים את התסריט ומקבלים את הסרט:\n${link}`,
        `מספר הזמנה: ${number}\nתאריך: ${day}\nשולם: ${paid}`,
        'שמרו את המייל הזה, ואל תעבירו את הקישור הלאה: כל מי שיש לו אותו יכול לנהל את ההזמנה.',
        'עד שלוחצים על הצילום אפשר לבטל בעמוד הזה ולקבל את כל הכסף בחזרה.',
      ].join('\n\n'),
    };
  }
  return {
    to: order.email,
    subject: `Your Inside Joke order: ${name}`,
    text: [
      'Thank you! Your payment went through.',
      `This is your order link. Use it to invite your friends, approve the script and get your film:\n${link}`,
      `Order number: ${number}\nDate: ${day}\nPaid: ${paid}`,
      "Keep this email, and don't pass the link on: anyone who has it can run the order.",
      'Until you start filming, you can cancel on that page for a full refund.',
    ].join('\n\n'),
  };
}
