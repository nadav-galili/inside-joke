import {
  createDb,
  orders,
  runMigrations,
  shopCounts,
  users,
  videos,
  type Db,
} from '@insidejoke/db';
import {
  AI_CONSENT_VERSION,
  FACE_CONSENT_VERSION,
  type FilmRequest,
  type Mail,
  type OrderView,
  type Script,
} from '@insidejoke/shared';
import { eq, sql } from 'drizzle-orm';
import { createApp, type AppDeps } from '../../app.ts';
import type { Storage } from '../../storage.ts';
import type { ShopRateLimits } from '../access.ts';
import type { ShopConfig } from '../config.ts';
import type { ShopMailer } from '../mails.ts';
import { payPalPayments } from '../paypal.ts';
import { testPayments } from '../test-pay.ts';
import { fakePayPal, TEST_PAYPAL } from './fake-paypal.ts';

export const testDbUrl = process.env.TEST_DATABASE_URL;
export const PUBLIC_URL = 'https://shop.test';
export const ADMIN_TOKEN = 'admin-secret';

/** A database per test file: files run side by side and count each other's rows otherwise. */
export async function openTestDb(suffix: string): Promise<Db> {
  const admin = createDb(testDbUrl!);
  const name = `${new URL(testDbUrl!).pathname.slice(1)}_${suffix}`;
  const exists = await admin.execute(sql`select 1 from pg_database where datname = ${name}`);
  if (exists.length === 0) await admin.execute(sql.raw(`create database "${name}"`));
  const url = new URL(testDbUrl!);
  url.pathname = `/${name}`;
  const db = createDb(url.toString());
  await runMigrations(db);
  for (const table of [users, orders, shopCounts]) await db.delete(table);
  return db;
}

const NO_LIMIT = { requests: 1_000_000, windowMs: 60_000 };
const NO_LIMITS: ShopRateLimits = {
  page: NO_LIMIT,
  asset: NO_LIMIT,
  createOrder: NO_LIMIT,
  token: NO_LIMIT,
  unknownToken: NO_LIMIT,
  webhook: NO_LIMIT,
  wrongTestCode: NO_LIMIT,
};

type Options = {
  /** `sandbox` is PayPal's play money on a public server: real calls, pretend orders. */
  payments?: 'test' | 'paypal' | 'sandbox';
  rateLimits?: Partial<ShopRateLimits>;
  app?: Partial<AppDeps>;
  sendMail?: ShopMailer;
  adminToken?: string | undefined;
  testCode?: string;
  assetsDir?: string;
  locales?: ShopConfig['locales'];
  schedule?: ShopConfig['schedule'];
};

/** The whole API with a shop on it, a fake R2, a fake PayPal and a mailbox. */
export function testShop(db: Db, options: Options = {}) {
  const objects = new Set<string>();
  const storage: Storage = {
    uploadUrl: async (key) => `https://r2.test/put/${key}`,
    readUrl: async (key, name) =>
      `https://r2.test/get/${key}${name ? `?name=${encodeURIComponent(name)}` : ''}`,
    exists: async (key) => objects.has(key),
    remove: async (key) => void objects.delete(key),
  };
  const paypal = fakePayPal();
  const mails: Mail[] = [];
  const app = createApp(db, {
    verifyToken: async (t) => t,
    storage,
    publicUrl: PUBLIC_URL,
    revenueCatWebhookAuth: 'Bearer rc',
    deleteAuthUser: async () => {},
    supportEmail: 'help@shop.test',
    dataController: 'Test Owner',
    rateLimits: { public: NO_LIMIT, user: NO_LIMIT },
    shop: {
      payments:
        options.payments === 'paypal'
          ? {
              paypal: payPalPayments(TEST_PAYPAL, paypal.send),
              test: options.testCode ? testPayments(PUBLIC_URL) : undefined,
            }
          : options.payments === 'sandbox'
            ? { test: payPalPayments(TEST_PAYPAL, paypal.send, 'test') }
            : { test: testPayments(PUBLIC_URL) },
      testCode: options.testCode,
      locales: options.locales,
      schedule: options.schedule,
      sendMail: options.sendMail ?? (async (mail) => void mails.push(mail)),
      adminToken: 'adminToken' in options ? options.adminToken : ADMIN_TOKEN,
      rateLimits: { ...NO_LIMITS, ...options.rateLimits },
      ...(options.assetsDir ? { assetsDir: options.assetsDir } : {}),
    },
    ...options.app,
  });

  async function call(method: string, path: string, body?: unknown, headers = {}) {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    // Tests read whichever fields they check.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = text.startsWith('{') ? (JSON.parse(text) as any) : null;
    return { status: res.status, headers: res.headers, text, body: json };
  }

  const NEW_ORDER = {
    product: 'league_awards',
    locale: 'en',
    name: 'Sunday League',
    email: 'Buyer@Example.com',
    adult: true,
    terms: true,
  };
  async function openOrder(overrides: Record<string, unknown> = {}) {
    const { status, body } = await call('POST', '/shop/api/orders', { ...NEW_ORDER, ...overrides });
    if (status !== 201) throw new Error(`order: ${status} ${JSON.stringify(body)}`);
    const { orderToken: token, checkoutUrl } = body as { orderToken: string; checkoutUrl: string };
    return { token, checkoutUrl, api: `/shop/api/orders/${token}`, order: await rowOf(token) };
  }
  const rowOf = async (token: string) =>
    (await db.select().from(orders).where(eq(orders.token, token)))[0]!;

  /** Opens an order and pays for it on the pretend page or the fake PayPal. */
  async function paidOrder(overrides: Record<string, unknown> = {}) {
    const opened = await openOrder(overrides);
    if (options.payments === 'paypal') {
      paypal.approve(opened.order.providerOrderId!, 'US');
      await call('GET', `/shop/return/${opened.token}`);
    } else {
      const pressed = await call('POST', `/shop/test-pay/${opened.token}`);
      await call('GET', pressed.headers.get('location')!);
    }
    return { ...opened, order: await rowOf(opened.token) };
  }

  /** A friend adds their own selfie from the invite page. Returns their manage link's path. */
  async function join(api: string, displayName: string) {
    const { inviteUrl } = (await call('GET', api)).body as OrderView;
    const invite = inviteUrl!.replace(PUBLIC_URL, '');
    const { key } = (await call('POST', `${invite}/upload-url`)).body as { key: string };
    objects.add(key);
    const joined = await call('POST', invite, {
      displayName,
      key,
      consentTextVersion: FACE_CONSENT_VERSION,
      aiConsentVersion: AI_CONSENT_VERSION,
      adult: true,
    });
    const view = (await call('GET', api)).body as OrderView;
    return {
      id: view.members.at(-1)!.id,
      key,
      manage: (joined.body as { manageUrl: string }).manageUrl.replace(PUBLIC_URL, ''),
    };
  }

  const film = (kind: string, cast: string[], extra: Partial<FilmRequest> = {}) => ({
    kind,
    style: 'telenovela',
    text: 'SECRET-CHAT-TEXT he benched his best player',
    castMemberIds: cast,
    starMemberId: cast[0] ?? null,
    ...extra,
  });
  const writeScripts = (api: string, films: unknown[]) =>
    call('POST', `${api}/scripts`, { films, aiConsentVersion: AI_CONSENT_VERSION });

  /** What the worker does when it has written every waiting script of the order. */
  async function scriptsWritten(orderId: string) {
    const drafts = await db.select().from(videos).where(eq(videos.orderId, orderId));
    for (const draft of drafts.filter((v) => v.status === 'draft')) {
      await db
        .update(videos)
        .set({ status: 'script_ready', script: scriptFor([draft.starMemberId!]) })
        .where(eq(videos.id, draft.id));
    }
  }
  const setFilm = (id: string, set: Partial<typeof videos.$inferInsert>) =>
    db.update(videos).set(set).where(eq(videos.id, id));

  /** What the worker does when a film is finished. */
  async function deliver(id: string) {
    const r2Key = `videos/${id}.mp4`;
    objects.add(r2Key);
    await setFilm(id, { status: 'ready', r2Key, readyAt: new Date() });
    return r2Key;
  }

  return {
    app,
    call,
    db,
    objects,
    paypal,
    mails,
    NEW_ORDER,
    openOrder,
    paidOrder,
    rowOf,
    join,
    film,
    writeScripts,
    scriptsWritten,
    setFilm,
    deliver,
  };
}
export type TestShop = ReturnType<typeof testShop>;

export const scriptFor = (memberIds: string[]): Script => ({
  title: 'המלך של הליגה',
  premise: 'He won.',
  setting: 'A throne room.',
  cast: memberIds.map((memberId, i) => ({ memberId, role: `ROLE ${i}`, direction: 'Proud.' })),
  beats: [
    { fromSecond: 0, toSecond: 7, action: 'a', speakerRole: 'ROLE 0', line: 'One', subtitle: '1' },
    { fromSecond: 7, toSecond: 15, action: 'b', speakerRole: null, line: '', subtitle: '2' },
  ],
  subtitleLanguage: 'en',
});
