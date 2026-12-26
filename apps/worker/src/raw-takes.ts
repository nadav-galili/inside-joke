import { generationJobs, videos, type Db } from '@insidejoke/db';
import * as Sentry from '@sentry/node';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ClaimedJob } from './claim.ts';
import type { Storage } from './storage.ts';

/** Where raw takes are kept. The retention sweep empties it once their film no longer needs them. */
export const TAKES_PREFIX = 'takes/';

/** What a finished `video` job leaves for `finish`. */
type TakeOutput = {
  /** fal's own link, which stops working after a day. */
  videoUrl: string;
  /** Our copy, missing only when copying failed. */
  r2Key?: string;
};

export type Download = (url: string, file: string) => Promise<void>;

/**
 * Copies a take from fal to our storage, so a film whose last step waits longer than fal keeps its
 * files doesn't lose what was paid for. A failed copy is reported and the take still counts:
 * `finish` normally runs within minutes, while fal still has it.
 */
export async function keepTake(
  job: Pick<ClaimedJob, 'id' | 'videoId'>,
  videoUrl: string,
  storage: Storage,
  download: Download,
): Promise<TakeOutput> {
  const workDir = await mkdtemp(path.join(tmpdir(), 'take-'));
  try {
    const file = path.join(workDir, 'take.mp4');
    await download(videoUrl, file);
    const r2Key = `${TAKES_PREFIX}${job.videoId}/${job.id}.mp4`;
    await storage.uploadFile(r2Key, file, 'video/mp4');
    return { videoUrl, r2Key };
  } catch (e) {
    console.error(`copying the take of job ${job.id} failed; fal deletes it in a day`, e);
    Sentry.captureException(e, { tags: { task: 'keep take' }, extra: { jobId: job.id } });
    return { videoUrl };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** A link to the newest finished take of every scene, in order. */
export async function finishedTakes(
  db: Db,
  storage: Storage,
  videoId: string,
  scenes: number,
): Promise<string[]> {
  const done = await db
    .select({ scene: generationJobs.scene, output: generationJobs.output })
    .from(generationJobs)
    .where(
      and(
        eq(generationJobs.videoId, videoId),
        eq(generationJobs.step, 'video'),
        eq(generationJobs.status, 'done'),
      ),
    )
    .orderBy(desc(generationJobs.updatedAt));
  return Promise.all(
    Array.from({ length: scenes }, async (_, scene) => {
      const take = done.find((d) => d.scene === scene)?.output as Partial<TakeOutput> | undefined;
      if (take?.r2Key) return storage.readUrl(take.r2Key);
      if (!take?.videoUrl) throw new Error(`no generated video for take ${scene} to finish`);
      return take.videoUrl;
    }),
  );
}

/** The copies that films still being made are waiting to be joined from. */
async function takesInUse(db: Db): Promise<Set<string>> {
  const rows = await db
    .select({ output: generationJobs.output })
    .from(generationJobs)
    .innerJoin(videos, eq(videos.id, generationJobs.videoId))
    .where(
      and(
        eq(generationJobs.step, 'video'),
        eq(generationJobs.status, 'done'),
        inArray(videos.status, ['paid', 'generating']),
      ),
    );
  return new Set(rows.flatMap((r) => (r.output as Partial<TakeOutput> | null)?.r2Key ?? []));
}

/** Deletes every copy written before `cutoff` that no film is waiting for; says how many. */
export async function sweepTakes(db: Db, storage: Storage, cutoff: Date): Promise<number> {
  const inUse = await takesInUse(db);
  let removed = 0;
  for await (const take of storage.list(TAKES_PREFIX)) {
    if (inUse.has(take.key) || take.modifiedAt > cutoff) continue;
    await storage.remove(take.key);
    removed++;
  }
  return removed;
}
