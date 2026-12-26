import type { Db } from '@insidejoke/db';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { createRequire } from 'node:module';
import path from 'node:path';

/** The migrations this worker was built with, shipped in the db package beside its code. */
export const MIGRATIONS = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve('@insidejoke/db')),
  '../drizzle',
);

/** Postgres's codes for a schema or a table that isn't there: a database never migrated. */
const MISSING = ['3F000', '42P01'];

function isMissingTable(e: unknown): boolean {
  for (let at = e; at instanceof Error; at = at.cause) {
    if ('code' in at && MISSING.includes(String(at.code))) return true;
  }
  return false;
}

/** How many of this worker's migrations the database hasn't had. A newer database is fine. */
export async function pendingMigrations(db: Db): Promise<number> {
  const known = readMigrationFiles({ migrationsFolder: MIGRATIONS });
  try {
    const [row] = await db.execute<{ last: string | null }>(
      sql`select max(created_at) as last from drizzle.__drizzle_migrations`,
    );
    return known.filter((m) => m.folderMillis > Number(row?.last ?? 0)).length;
  } catch (e) {
    if (isMissingTable(e)) return known.length;
    throw e;
  }
}

/**
 * Waits until the API, which runs the migrations when it starts, has brought the database up to
 * what this worker expects. Both deploy at once and either can be first; claiming before then
 * would fail every job on a missing column. Says so once.
 */
export async function waitForSchema(
  db: Db,
  { everyMs = 5000, log = console.warn }: { everyMs?: number; log?: (line: string) => void } = {},
): Promise<void> {
  let waited = false;
  for (let pending; (pending = await pendingMigrations(db)) > 0;) {
    if (!waited) {
      log(
        `waiting for the API to migrate the database: ${pending} migration(s) behind this worker`,
      );
    }
    waited = true;
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
  if (waited) console.log('the database is up to date');
}
