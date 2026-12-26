import { createDb } from '@insidejoke/db';
import { sql } from 'drizzle-orm';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { testDbUrl } from './test/kit.ts';

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe.skipIf(!testDbUrl)('starting the API', () => {
  it('migrates a new database and serves the app although the shop is set up wrong', async () => {
    const admin = createDb(testDbUrl!);
    const url = new URL(testDbUrl!);
    url.pathname += '_shop_start';
    const name = url.pathname.slice(1);
    await admin.execute(sql.raw(`drop database if exists "${name}" with (force)`));
    await admin.execute(sql.raw(`create database "${name}"`));
    const api = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: API,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: '0',
        DATABASE_URL: url.toString(),
        PUBLIC_URL: 'https://shop.test',
        CLERK_SECRET_KEY: 'sk_test_x',
        R2_ACCOUNT_ID: 'x',
        R2_BUCKET: 'x',
        R2_ACCESS_KEY_ID: 'x',
        R2_SECRET_ACCESS_KEY: 'x',
        REVENUECAT_WEBHOOK_AUTH: 'x',
        SHOP_PAYMENTS: 'paypal',
      },
    });
    try {
      let output = '';
      const port = await new Promise<string>((resolve, reject) => {
        const read = (chunk: Buffer) => {
          output += chunk.toString();
          const listening = /listening on :(\d+), shop payments: off/.exec(output);
          if (listening) resolve(listening[1]!);
        };
        api.stdout.on('data', read);
        api.stderr.on('data', read);
        api.on('exit', () => reject(new Error(`the API stopped: ${output}`)));
      });
      expect(output).toContain('the shop stays off');
      expect((await fetch(`http://localhost:${port}/health`)).status).toBe(200);
      expect((await fetch(`http://localhost:${port}/privacy`)).status).toBe(200);
      expect((await fetch(`http://localhost:${port}/league`)).status).toBe(404);
      const [row] = await createDb(url.toString()).execute(sql`select count(*)::int n from orders`);
      expect(row).toEqual({ n: 0 });
    } finally {
      api.removeAllListeners('exit');
      api.kill();
    }
  }, 30_000);
});
