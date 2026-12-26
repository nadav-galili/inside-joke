import { generationJobs, videos } from '@insidejoke/db';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { claimNextJob, isFairTurn } from './claim.ts';
import { clearJobs, seedVideo, testDb, testDbUrl } from './test/fixtures.ts';
import { queueTakes, seedOrder } from './test/orders.ts';

describe.skipIf(!testDbUrl)('claimNextJob with web orders', () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  beforeAll(async () => {
    db = await testDb();
  });
  beforeEach(async () => {
    await clearJobs(db);
  });

  /** A free app video whose job has waited `minutes`. */
  async function freeJob(minutes: number) {
    const { video } = await seedVideo(db);
    await db.insert(generationJobs).values({
      videoId: video.id,
      step: 'video',
      runAfter: sql`now() - make_interval(mins => ${minutes})`,
    });
    return video.id;
  }

  it('takes every job of a paid order while over budget, and none of a pretend one', async () => {
    const { film } = await seedOrder(db);
    await queueTakes(db, film);
    // Its script too, and even a film that was somehow left marked as free.
    await db.insert(generationJobs).values({ videoId: film.id, step: 'script' });
    await db.update(videos).set({ watermarked: true }).where(eq(videos.id, film.id));
    const pretend = await seedOrder(db, { provider: 'test' });
    await queueTakes(db, pretend.film);
    await freeJob(60);
    const taken = [];
    for (let job; (job = await claimNextJob(db, { paidOnly: true }));) taken.push(job.videoId);
    expect(taken).toEqual([film.id, film.id, film.id, film.id]);
  });

  it('serves paid orders first in a backlog, but lets the longest-waiting job in on its turn', async () => {
    const oldest = await freeJob(60);
    const old = await freeJob(30);
    const { film } = await seedOrder(db);
    await queueTakes(db, film);
    const taken = [];
    for (let n = 1, job; (job = await claimNextJob(db, { fair: isFairTurn(n) })); n++) {
      taken.push(job.videoId);
    }
    expect(taken).toEqual([film.id, film.id, film.id, oldest, old]);

    // With a backlog of paid work, a free job still gets every fourth turn.
    await clearJobs(db);
    const waiting = await freeJob(60);
    const busy = await seedOrder(db);
    await queueTakes(db, busy.film);
    await queueTakes(db, busy.film);
    const turns = [];
    for (let n = 1; n <= 4; n++) {
      turns.push((await claimNextJob(db, { fair: isFairTurn(n) }))!.videoId);
    }
    expect(turns[3]).toBe(waiting);
  });

  it('never gives one job to two workers', async () => {
    const { film } = await seedOrder(db);
    await queueTakes(db, film);
    const claimed = await Promise.all(Array.from({ length: 6 }, () => claimNextJob(db)));
    const scenes = claimed.flatMap((job) => (job ? [job.scene] : []));
    expect(scenes.sort()).toEqual([0, 1, 2]);
  });
});
