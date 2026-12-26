/**
 * The API with the shop on pretend payments, for trying the shop on this machine:
 *
 *   DATABASE_URL=… PORT=3000 FAKE_WORKER=1 pnpm --filter api shop:dev
 *
 * Needs only Postgres. Files are kept in SHOP_DEV_DIR (a temporary folder by default), emails are
 * printed, and signing in to the app doesn't work. With FAKE_WORKER=1 scripts and films appear
 * after a few seconds without any AI; without it, run the real worker beside it.
 */
import { createDb, runMigrations } from '@insidejoke/db';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../app.ts';
import { diskStorage } from './dev-storage.ts';
import { startFakeWorker } from './fake-worker.ts';
import { testPayments } from './test-pay.ts';

if (process.env.NODE_ENV === 'production') {
  throw new Error('shop:dev gives films away and serves files openly: never in production');
}
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');

const port = Number(process.env.PORT ?? 3000);
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, '');
const dir = process.env.SHOP_DEV_DIR ?? path.join(tmpdir(), 'inside-joke-shop-dev');

const db = createDb(databaseUrl);
await runMigrations(db);
const { storage, routes, copyIn } = diskStorage(dir, publicUrl);

const app = new Hono();
// Before the API, whose size limit is meant for JSON and not for a selfie.
app.route('/', routes);
app.route(
  '/',
  createApp(db, {
    verifyToken: async () => null,
    storage,
    publicUrl,
    revenueCatWebhookAuth: crypto.randomUUID(),
    deleteAuthUser: async () => {},
    supportEmail: process.env.SUPPORT_EMAIL ?? 'support@example.com',
    dataController: process.env.DATA_CONTROLLER ?? 'Development only',
    shop: {
      payments: { test: testPayments(publicUrl) },
      seller: {
        name: 'Development seller',
        id: '000000000',
        address: '1 Example St, Testville',
        phone: '+000 000 0000',
        email: 'support@example.com',
      },
      adminToken: process.env.SHOP_ADMIN_TOKEN ?? 'dev',
      sendMail: async ({ to, subject, text }) =>
        console.log(`\n--- email to ${to}: ${subject}\n${text}\n---\n`),
    },
  }),
);

if (process.env.FAKE_WORKER === '1') startFakeWorker(db, copyIn);
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, () => {
  console.log(`shop on ${publicUrl} (pretend payments, files in ${dir})`);
});
