import { faces, groups, users, videos, type Db } from '@insidejoke/db';
import { and, eq, inArray, isNotNull, isNull, lt, ne } from 'drizzle-orm';
import { sweepTakes } from './raw-takes.ts';
import type { Storage } from './storage.ts';

/** How long pasted chat text is kept for a script nobody approved (privacy policy). */
export const CHAT_TEXT_DAYS = 7;
/**
 * An object nothing points to is deleted once it's this old. The grace covers an upload whose row
 * isn't written yet: a selfie being joined, or a finished video being saved.
 */
export const ORPHAN_GRACE_HOURS = 24;
/** The R2 prefixes that hold people's faces and videos. */
const SWEPT_PREFIXES = ['faces/', 'videos/'];
/** A selfie from the invite page, uploaded before its friend presses join, under its group's id. */
const JOIN_UPLOAD = /^faces\/join\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\//;
/** Up to this many orphans are always removed; more than that only while they're a minority. */
const MAX_ORPHANS_WITHOUT_CHECK = 5;

const hoursAgo = (now: Date, hours: number) => new Date(now.getTime() - hours * 3600_000);
export const daysAgo = (now: Date, days: number) => hoursAgo(now, days * 24);

export type SweepResult = {
  chatTextCleared: number;
  scriptsCleared: number;
  objectsRemoved: number;
  takesRemoved: number;
};

/**
 * Deletes personal data the app no longer needs: chat text of scripts left unapproved, the script
 * of a deleted video, and any selfie or video file in R2 that no live row uses (a removed friend's
 * selfie, an abandoned upload, a file left behind by a failed deletion). A raw take goes a day
 * after it was filmed, once its film is ready or won't be made.
 *
 * Raw takes go first and on their own: every one ends up unused, so they say nothing about whether
 * this is the right database, and a doubt about the other files must not keep them.
 */
export async function sweepExpiredData(
  db: Db,
  storage: Storage,
  now = new Date(),
): Promise<SweepResult> {
  const cutoff = hoursAgo(now, ORPHAN_GRACE_HOURS);
  const [takes] = await Promise.allSettled([sweepTakes(db, storage, cutoff)]);
  // Logged here too, in case the rest fails for a reason of its own.
  if (takes.status === 'rejected') console.error('sweeping raw takes failed', takes.reason);
  const chat = await db
    .update(videos)
    .set({ inputText: null })
    .where(and(isNotNull(videos.inputText), lt(videos.createdAt, daysAgo(now, CHAT_TEXT_DAYS))))
    .returning({ id: videos.id });
  const scripts = await db
    .update(videos)
    .set({ script: null, inputText: null })
    .where(and(eq(videos.status, 'deleted'), isNotNull(videos.script)))
    .returning({ id: videos.id });

  const inUse = new Set<string>();
  const activeFaces = await db
    .select({ key: faces.r2Key })
    .from(faces)
    .where(isNull(faces.revokedAt));
  const selfies = await db
    .select({ key: users.selfieKey })
    .from(users)
    .where(isNotNull(users.selfieKey));
  const liveVideos = await db
    .select({ key: videos.r2Key })
    .from(videos)
    .where(and(isNotNull(videos.r2Key), ne(videos.status, 'deleted')));
  for (const row of [...activeFaces, ...selfies, ...liveVideos]) if (row.key) inUse.add(row.key);

  let listed = 0;
  let orphans: string[] = [];
  for (const prefix of SWEPT_PREFIXES) {
    for await (const object of storage.list(prefix)) {
      listed++;
      if (!inUse.has(object.key) && object.modifiedAt <= cutoff) orphans.push(object.key);
    }
  }
  // Uploads nobody joined with pile up with every closed tab, so they are deleted without counting
  // as a sign of a wrong database.
  const abandoned = await neverJoined(db, orphans);
  for (const key of abandoned) await storage.remove(key);
  orphans = orphans.filter((key) => !abandoned.has(key));
  listed -= abandoned.size;
  // A worker pointed at the wrong or an empty database would see every file as unused. Orphans
  // are a trickle, so a sweep that would empty most of the bucket stops instead.
  const suspicious =
    inUse.size === 0 || (orphans.length > MAX_ORPHANS_WITHOUT_CHECK && orphans.length > listed / 2);
  if (orphans.length > 0 && suspicious) {
    throw new SweepTooLargeError(orphans.length, listed);
  }
  for (const key of orphans) await storage.remove(key);
  if (takes.status === 'rejected') throw takes.reason;
  return {
    chatTextCleared: chat.length,
    scriptsCleared: scripts.length,
    objectsRemoved: abandoned.size + orphans.length,
    takesRemoved: takes.value,
  };
}

/**
 * The invite-page uploads among `keys` that no friend ever joined with. Only a group this database
 * knows can say so: that proves the bucket is its own. The rest stay ordinary orphans, which a
 * wrong database is caught by.
 */
async function neverJoined(db: Db, keys: string[]): Promise<Set<string>> {
  const groupOf = new Map(
    keys.flatMap((key) => {
      const id = JOIN_UPLOAD.exec(key)?.[1];
      return id ? [[key, id] as const] : [];
    }),
  );
  if (groupOf.size === 0) return new Set();
  const known = await db
    .select({ id: groups.id })
    .from(groups)
    .where(inArray(groups.id, [...new Set(groupOf.values())]));
  const ids = new Set(known.map((g) => g.id));
  const uploads = [...groupOf].flatMap(([key, id]) => (ids.has(id) ? [key] : []));
  if (uploads.length === 0) return new Set();
  // A selfie that was joined with and later removed has a row, and is an ordinary orphan.
  const joined = await db
    .select({ key: faces.r2Key })
    .from(faces)
    .where(inArray(faces.r2Key, uploads));
  const used = new Set(joined.map((f) => f.key));
  return new Set(uploads.filter((key) => !used.has(key)));
}

/** The sweep found most of the bucket unused, which points at a wrong database, not orphans. */
export class SweepTooLargeError extends Error {
  constructor(orphans: number, listed: number) {
    super(`refusing to remove ${orphans} of ${listed} objects; check DATABASE_URL and R2_BUCKET`);
  }
}
