import { createDb, runMigrations, type Db } from '@insidejoke/db';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, pendingMigrations, waitForSchema } from './schema-wait.ts';
import { spentInLastDay } from './spend.ts';
import { testDb, testDbUrl } from './test/fixtures.ts';

type Journal = { entries: { tag: string }[] };

/** The migrations up to and without `tag`, as an older release had them. */
async function migrationsBefore(tag: string): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), 'migrations-'));
  await cp(MIGRATIONS, folder, { recursive: true });
  const file = path.join(folder, 'meta/_journal.json');
  const journal = JSON.parse(await readFile(file, 'utf8')) as Journal;
  const at = journal.entries.findIndex((e) => e.tag === tag);
  if (at < 0) throw new Error(`no migration ${tag}`);
  await writeFile(file, JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }));
  return folder;
}

describe.skipIf(!testDbUrl)('a database older than the worker', () => {
  let server: Db;
  const made: string[] = [];
  beforeAll(async () => {
    server = await testDb();
  });
  afterAll(async () => {
    for (const name of made) {
      await server.execute(sql`drop database if exists ${sql.identifier(name)} with (force)`);
    }
  });

  /** An empty database of its own for one test. */
  async function emptyDb(): Promise<Db> {
    const url = new URL(testDbUrl!);
    const name = `${url.pathname.slice(1)}_${crypto.randomUUID().slice(0, 8)}`;
    await server.execute(sql`create database ${sql.identifier(name)}`);
    made.push(name);
    url.pathname = name;
    return createDb(url.href);
  }

  it('waits, saying so once, until the API has migrated it', async () => {
    const db = await emptyDb();
    expect(await pendingMigrations(db)).toBeGreaterThan(5);
    await migrate(db, { migrationsFolder: await migrationsBefore('0006_provider_spend') });
    expect(await pendingMigrations(db)).toBeGreaterThan(0);

    const lines: string[] = [];
    let ready = false;
    const waiting = waitForSchema(db, { everyMs: 10, log: (line) => lines.push(line) }).then(
      () => (ready = true),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(ready).toBe(false);
    await runMigrations(db);
    await waiting;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('waiting for the API to migrate the database');
  });

  it('does not wait for a database that is up to date', async () => {
    const lines: string[] = [];
    await waitForSchema(server, { log: (line) => lines.push(line) });
    expect(lines).toEqual([]);
  });

  it('carries over what was spent before the spend table existed, once', async () => {
    const db = await emptyDb();
    await migrate(db, { migrationsFolder: await migrationsBefore('0006_provider_spend') });
    await db.execute(sql`
      with u as (insert into users (clerk_user_id) values ('u') returning id),
      g as (insert into groups (owner_id, name, invite_code) select id, 'g', 'c' from u returning id, owner_id),
      v as (
        insert into videos (group_id, creator_id, style, watermarked)
        select id, owner_id, 'telenovela', false from g returning id
      )
      insert into generation_jobs (video_id, step, status, cost_usd, request_id, updated_at)
      select v.id, j.step::generation_step, j.status::job_status, j.cost, j.request, now() - j.ago
      from v, (values
        ('script', 'done', 0.1, 'msg', interval '1 hour'),
        ('video', 'done', 0.76, 'a', interval '1 hour'),
        ('video', 'running', 0, 'b', interval '1 minute'),
        ('video', 'queued', 0, null, interval '1 minute'),
        ('video', 'done', 9, 'c', interval '2 days')
      ) as j (step, status, cost, request, ago)
    `);
    await runMigrations(db);
    // The running take is counted from its job until a worker with the log picks it up.
    expect(await spentInLastDay(db)).toBeCloseTo(1.61);
    const rows = await db.execute(sql`select amount_usd, paid from provider_spend order by at, 1`);
    expect(rows.map((r) => [Number(r.amount_usd), r.paid])).toEqual([
      [9, true],
      [0.1, true],
      [0.76, true],
    ]);
    await db.execute(sql`delete from generation_jobs where status = 'done'`);
    expect(await spentInLastDay(db)).toBeCloseTo(1.61);
  });
});
