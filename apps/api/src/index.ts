import { createClerkClient } from '@clerk/backend';
import { serve } from '@hono/node-server';
import * as Sentry from '@sentry/node';
import { createApp, freeVideosPerDay } from './app.ts';
import { clerkVerifyToken } from './auth.ts';
import { createDb, runMigrations } from '@insidejoke/db';
import { shopFromEnv } from './shop/config.ts';
import { withoutSecrets } from './shop/secrets.ts';
import { r2Storage } from './storage.ts';

/** How often to look for payments that no return or event told us about. */
const MISSED_PAYMENTS_MS = 3 * 60_000;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

/** Each round starts a while after the last one ended, so a slow one is never overtaken. */
function repeat(job: () => Promise<void>): void {
  setTimeout(() => void job().finally(() => repeat(job)), MISSED_PAYMENTS_MS).unref();
}

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    beforeSend: (event) => withoutSecrets(event),
  });
}

const port = Number(process.env.PORT ?? 3000);
const publicUrl = required('PUBLIC_URL').replace(/\/$/, '');
const db = createDb(required('DATABASE_URL'));
await runMigrations(db);
// After the migrations, which the worker waits for whether or not the shop can open.
const shop = shopFromEnv(process.env, publicUrl);

const clerkSecretKey = required('CLERK_SECRET_KEY');
const clerk = createClerkClient({ secretKey: clerkSecretKey });

const app = createApp(db, {
  verifyToken: clerkVerifyToken(clerkSecretKey),
  storage: r2Storage({
    accountId: required('R2_ACCOUNT_ID'),
    bucket: required('R2_BUCKET'),
    accessKeyId: required('R2_ACCESS_KEY_ID'),
    secretAccessKey: required('R2_SECRET_ACCESS_KEY'),
  }),
  publicUrl,
  revenueCatWebhookAuth: required('REVENUECAT_WEBHOOK_AUTH'),
  freeVideosPerDay: freeVideosPerDay(),
  deleteAuthUser: async (id) => {
    await clerk.users.deleteUser(id);
  },
  supportEmail: process.env.SUPPORT_EMAIL,
  dataController: process.env.DATA_CONTROLLER,
  shop: shop ? { ...shop, schedule: repeat } : undefined,
});
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  const payments = !shop ? 'off' : shop.payments.paypal ? 'paypal' : 'test';
  console.log(`api listening on :${info.port}, shop payments: ${payments}`);
});
