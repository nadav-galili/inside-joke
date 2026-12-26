import type { Db } from '@insidejoke/db';
import * as Sentry from '@sentry/node';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { shopMailer } from './mails.ts';
import { openTestDb, testDbUrl, testShop } from './test/kit.ts';

const MAIL = { to: 'buyer@example.com', subject: 's', text: 't' };
const KEYS = { apiKey: 'k', from: 'f@shop.test' };

describe('the shop’s mailer', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says when an email was lost, and nothing when there is no mail to send with', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const answers = (status: number) => (async () => new Response('', { status })) as typeof fetch;
    await expect(shopMailer(KEYS, answers(200))(MAIL)).resolves.toBeUndefined();
    await expect(shopMailer(KEYS, answers(422))(MAIL)).rejects.toThrow('422');
    const down = (async () => {
      throw new Error('ECONNRESET');
    }) as typeof fetch;
    await expect(shopMailer(KEYS, down)(MAIL)).rejects.toThrow('ECONNRESET');
    const none = shopMailer({ apiKey: undefined, from: undefined }, down);
    await expect(none(MAIL)).resolves.toBeUndefined();
  });
});

describe.skipIf(!testDbUrl)('a lost order email', () => {
  let db: Db;
  beforeAll(async () => {
    db = await openTestDb('shop_mail');
  });

  it('is reported with the order id and nothing about the buyer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const events: unknown[] = [];
    Sentry.init({
      dsn: 'https://key@sentry.test/1',
      defaultIntegrations: false,
      beforeSend: (event) => {
        events.push(event);
        return null;
      },
    });
    const down = (async () => new Response('', { status: 500 })) as typeof fetch;
    const shop = testShop(db, { sendMail: shopMailer(KEYS, down) });
    const { token, order } = await shop.paidOrder({ name: 'Secret League' });
    expect((await shop.rowOf(token)).status).toBe('paid');
    await vi.waitFor(() => expect(events).toHaveLength(1));
    await Sentry.close();
    const sent = JSON.stringify(events);
    expect(sent).toContain(order.id);
    for (const secret of ['buyer@example.com', 'Secret League', token]) {
      expect(sent).not.toContain(secret);
    }
  });
});
