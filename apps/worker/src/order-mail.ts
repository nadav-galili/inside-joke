import type { orders } from '@insidejoke/db';
import type { FilmKind, SendMail, ShopLocale } from '@insidejoke/shared';

export type FailureReason = 'content' | 'consent' | 'other';
export type OrderNews =
  { outcome: 'delivered' } | { outcome: 'failed'; kind: FilmKind; reason: FailureReason };
type Order = Pick<typeof orders.$inferSelect, 'token' | 'email' | 'locale' | 'name' | 'product'>;
/** Emails the buyer of a web order. Never throws. */
export type OrderMailer = (order: Order, news: OrderNews) => Promise<void>;

const FILM_NAMES: Record<ShopLocale, Record<FilmKind, string>> = {
  en: {
    chat: 'your film',
    champion: 'the champion film',
    loser: 'the last-place film',
    worst_trade: 'the worst-trade film',
    birthday: 'the birthday film',
  },
  he: {
    chat: 'הסרט שלכם',
    champion: 'סרט האליפות',
    loser: 'הסרט של המקום האחרון',
    worst_trade: 'הסרט של הטרייד הכי גרוע',
    birthday: 'סרט יום ההולדת',
  },
};

const REASONS: Record<ShopLocale, Record<FailureReason, string>> = {
  en: {
    content: 'It did not pass our safety check. Changing the story a little usually solves it.',
    consent:
      'Someone in it removed their selfie. Pick a different cast, or ask them to add it again.',
    other: 'Something broke on our side.',
  },
  he: {
    content: 'הוא לא עבר את בדיקת הבטיחות שלנו. בדרך כלל שינוי קטן בסיפור פותר את זה.',
    consent:
      'מישהו שמשתתף בו הסיר את הסלפי שלו. אפשר לבחור משתתפים אחרים, או לבקש ממנו להוסיף שוב.',
    other: 'משהו השתבש אצלנו.',
  },
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The subject and text of one email, in the language the order was made in. */
export function orderMail(order: Order, news: OrderNews, link: string) {
  const several = order.product === 'league_awards';
  // The name goes in the subject line, so it stays on one line.
  const name = order.name.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (order.locale === 'he') {
    if (news.outcome === 'delivered') {
      return {
        subject: several ? `הסרטים של ${name} מוכנים` : `הסרט של ${name} מוכן`,
        text: `${several ? 'הסרטים שלכם מוכנים' : 'הסרט שלכם מוכן'}. כאן אפשר לצפות, להוריד ולקבל קישור לשליחה לכולם:\n\n${link}\n\nהקישור הזה הוא שלכם בלבד: מי שמחזיק בו מנהל את ההזמנה. לחברים שולחים את קישור הצפייה שמופיע בעמוד.\n\nInside Joke`,
      };
    }
    return {
      subject: `לא הצלחנו להכין את ${FILM_NAMES.he[news.kind]}`,
      text: `לא הצלחנו להכין את ${FILM_NAMES.he[news.kind]}. ${REASONS.he[news.reason]}\n\nאפשר להכין אותו מחדש בעמוד ההזמנה, בלי תשלום נוסף. אם עדיין אין לכם אף סרט מוכן, אפשר לקבל שם גם החזר כספי מלא:\n\n${link}\n\nInside Joke`,
    };
  }
  if (news.outcome === 'delivered') {
    return {
      subject: several ? `The films for ${name} are ready` : `The film for ${name} is ready`,
      text: `${several ? 'Your films are ready' : 'Your film is ready'}. Watch, download and get the link to send to everyone here:\n\n${link}\n\nKeep this link to yourself: whoever has it runs the order. Send your friends the watch link you find on that page.\n\nInside Joke`,
    };
  }
  const film = FILM_NAMES.en[news.kind];
  return {
    subject: `We couldn't make ${film}`,
    text: `${capital(film)} didn't work out. ${REASONS.en[news.reason]}\n\nYou can make it again from your order page at no extra cost. If none of your films are ready yet, you can get a full refund there instead:\n\n${link}\n\nInside Joke`,
  };
}

/** Without the shop's address there is no link to send, so nothing is sent. */
export function orderMailer(sendMail: SendMail, publicUrl: string | undefined): OrderMailer {
  const base = publicUrl?.replace(/\/$/, '');
  return async (order, news) => {
    if (!order.email || !base) return;
    try {
      const mail = orderMail(order, news, `${base}/o/${order.token}`);
      await sendMail({ to: order.email, ...mail });
    } catch (e) {
      console.error(`email for a ${order.product} order failed`, e);
    }
  };
}

/**
 * What to say at start when order emails can't be sent, or null when all is set. Without it a
 * missing setting would only show as buyers who never hear that their film is ready.
 */
export function missingMailSettings(env: NodeJS.ProcessEnv): string | null {
  const missing = ['PUBLIC_URL', 'RESEND_API_KEY', 'MAIL_FROM'].filter((name) => !env[name]);
  if (missing.length === 0) return null;
  return `no order emails will be sent: ${missing.join(', ')} not set`;
}
