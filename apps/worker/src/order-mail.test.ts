import type { Mail } from '@insidejoke/shared';
import { describe, expect, it } from 'vitest';
import { missingMailSettings, orderMailer, type OrderNews } from './order-mail.ts';

const order = {
  token: 'secret',
  email: 'buyer@example.com',
  locale: 'en' as const,
  name: 'The Basement',
  product: 'league_awards' as const,
};
const failed: OrderNews = { outcome: 'failed', kind: 'loser', reason: 'content' };

async function sent(
  change: Partial<Parameters<ReturnType<typeof orderMailer>>[0]>,
  news: OrderNews,
) {
  const mails: Mail[] = [];
  const mailer = orderMailer(async (mail) => void mails.push(mail), 'https://shop.test/');
  await mailer({ ...order, ...change }, news);
  return mails;
}

describe('orderMailer', () => {
  it('sends the order link when the films are ready', async () => {
    const [mail] = await sent({}, { outcome: 'delivered' });
    expect(mail!.to).toBe('buyer@example.com');
    expect(mail!.subject).toBe('The films for The Basement are ready');
    expect(mail!.text).toContain('\n\nhttps://shop.test/o/secret\n\n');
  });

  it('says which film failed, why, and what they can do', async () => {
    const [mail] = await sent({}, failed);
    expect(mail!.subject).toBe("We couldn't make the last-place film");
    expect(mail!.text).toContain('safety check');
    expect(mail!.text).toContain('at no extra cost');
    expect(mail!.text).toContain('full refund');
    expect(mail!.text).toContain('https://shop.test/o/secret');
  });

  it('writes in Hebrew for a Hebrew order', async () => {
    const [ready] = await sent(
      { locale: 'he', product: 'birthday_film', name: 'דני' },
      { outcome: 'delivered' },
    );
    expect(ready!.subject).toBe('הסרט של דני מוכן');
    const [sorry] = await sent({ locale: 'he' }, failed);
    expect(sorry!.text).toContain('החזר כספי מלא');
    expect(sorry!.text).toContain('https://shop.test/o/secret');
  });

  it('sends nothing without an address to send to or a link to send', async () => {
    expect(await sent({ email: null }, failed)).toEqual([]);
    const mails: Mail[] = [];
    await orderMailer(async (mail) => void mails.push(mail), undefined)(order, failed);
    expect(mails).toEqual([]);
  });

  it('never throws', async () => {
    const mailer = orderMailer(async () => {
      throw new Error('down');
    }, 'https://shop.test');
    await expect(mailer(order, failed)).resolves.toBeUndefined();
  });
});

describe('missingMailSettings', () => {
  const all = { PUBLIC_URL: 'https://shop.test', RESEND_API_KEY: 'k', MAIL_FROM: 'a@shop.test' };

  it('names exactly what is missing, and is quiet when nothing is', () => {
    expect(missingMailSettings(all)).toBeNull();
    expect(missingMailSettings({ ...all, MAIL_FROM: '' })).toBe(
      'no order emails will be sent: MAIL_FROM not set',
    );
    expect(missingMailSettings({})).toBe(
      'no order emails will be sent: PUBLIC_URL, RESEND_API_KEY, MAIL_FROM not set',
    );
  });
});
