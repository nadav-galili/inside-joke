import { generationJobs, orders, providerSpend, users, videos } from '@insidejoke/db';
import { and, eq, sql } from 'drizzle-orm';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { claimNextJob, requeueStaleJobs, STALE_AFTER_SECONDS } from './claim.ts';
import { ffmpeg, probe } from './ffmpeg.ts';
import { UnusableScriptError, type ScriptInput } from './providers/script-writer.ts';
import type { VideoRequest } from './providers/video-generator.ts';
import { runJob } from './run-job.ts';
import { spentInLastDay } from './spend.ts';
import { createSteps, WorkerStoppingError, type StepDeps } from './steps.ts';
import { clearJobs, testDb, testDbUrl } from './test/fixtures.ts';
import { queueTakes, sampleFilm, seedOrder } from './test/orders.ts';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

describe.skipIf(!testDbUrl || !hasFfmpeg)('a film of three takes', { timeout: 60_000 }, () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  let dir: string;
  let raw: string;
  beforeAll(async () => {
    db = await testDb();
    dir = await mkdtemp(path.join(tmpdir(), 'film-test-'));
    raw = path.join(dir, 'raw.mp4');
    await ffmpeg([
      ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=432x768:rate=24:duration=2'],
      ...['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2'],
      ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', raw],
    ]);
  });
  beforeEach(async () => {
    await clearJobs(db);
  });

  const safe = { safe: true, reason: 'fine', costUsd: 0.01, model: 'm' };
  /** Steps with fake providers, and what those were asked for. */
  function fakes(own: Partial<StepDeps> = {}) {
    const requests: VideoRequest[] = [];
    const written: ScriptInput[] = [];
    const downloads: string[] = [];
    const frames: string[] = [];
    const finals = new Map<string, string>();
    const steps = createSteps(db, {
      writeScript: async (input) => {
        written.push(input);
        const cast = input.cast.map((c) => ({ id: c.memberId }));
        const script = sampleFilm(cast, input.scenes ?? 1);
        return { script, costUsd: 0.05, model: 'm', requestId: 'msg' };
      },
      generateVideo: async (req) => {
        requests.push(req);
        const take = /\(take (\d)\)/.exec(req.prompt)![1]!;
        const requestId = req.resumeRequestId ?? `req_${take}`;
        if (!req.resumeRequestId) await req.onSubmitted?.(requestId);
        return { videoUrl: `https://fal.test/${take}.mp4`, costUsd: 0.75, model: 'm', requestId };
      },
      storage: {
        readUrl: async (key) => key,
        uploadFile: async (key, file) => {
          const copy = path.join(dir, key.replace(/\//g, '_'));
          await copyFile(file, copy);
          finals.set(key, copy);
        },
        remove: async () => {},
        list: async function* () {},
      },
      moderate: async (paths) => {
        frames.push(...paths);
        return safe;
      },
      moderateScript: async () => safe,
      download: async (url, file) => {
        downloads.push(url);
        await copyFile(raw, file);
      },
      ...own,
    });
    return { steps, requests, written, downloads, frames, finals };
  }
  const claim = async () => (await claimNextJob(db))!;

  it('films each take on its own beats, resumes a paid one, and joins them in order', async () => {
    const { film } = await seedOrder(db);
    await queueTakes(db, film);
    const { steps, requests, downloads, frames, finals } = fakes();

    // A worker dies holding the first take it claimed, after fal accepted it.
    const lost = await claim();
    await db
      .update(generationJobs)
      .set({ requestId: 'req_paid', updatedAt: sql`now() - interval '10 minutes'` })
      .where(eq(generationJobs.id, lost.id));
    await Promise.all([runJob(db, await claim(), steps), runJob(db, await claim(), steps)]);
    expect(await requeueStaleJobs(db, STALE_AFTER_SECONDS)).toEqual([lost.id]);
    await runJob(db, await claim(), steps);

    expect(requests.map((r) => r.resumeRequestId ?? null)).toEqual([null, null, 'req_paid']);
    const lostTake = `(take ${lost.scene + 1})`;
    expect(requests[2]!.prompt).toContain(lostTake);
    expect(requests[0]!.prompt).not.toContain(lostTake);

    // Every take was copied when it was ready, and the film is joined from the copies.
    const fromFal = [1, 2, 3].map((n) => `https://fal.test/${n}.mp4`);
    expect([...downloads].sort()).toEqual(fromFal);
    const jobs = await db
      .select()
      .from(generationJobs)
      .where(eq(generationJobs.videoId, film.id))
      .orderBy(generationJobs.scene);
    const copies = jobs
      .filter((j) => j.step === 'video')
      .map((j) => `takes/${film.id}/${j.id}.mp4`);
    downloads.length = 0;
    await runJob(db, await claim(), steps);
    expect([...downloads].sort()).toEqual([...copies].sort());
    expect(frames).toHaveLength(12);
    const final = await probe(finals.get(`videos/${film.id}.mp4`)!);
    expect(Math.abs(final.duration - 6)).toBeLessThan(0.15);
    const [row] = await db.select().from(videos).where(eq(videos.id, film.id));
    expect(row).toMatchObject({ status: 'ready', r2Key: `videos/${film.id}.mp4` });
    const [order] = await db.select().from(orders).where(eq(orders.id, film.orderId!));
    expect(order!.deliveredAt).not.toBeNull();
  });

  it('uses fal’s link when a copy failed, and films nothing again', async () => {
    const { film } = await seedOrder(db);
    await queueTakes(db, film);
    const { steps, requests, downloads } = fakes({
      storage: {
        readUrl: async (key) => key,
        uploadFile: async (key) => {
          if (key.startsWith('takes/')) throw new Error('R2 is down');
        },
        remove: async () => {},
        list: async function* () {},
      },
    });
    for (let i = 0; i < 4; i++) await runJob(db, await claim(), steps);
    expect(requests).toHaveLength(3);
    expect(downloads.slice(3).sort()).toEqual([1, 2, 3].map((n) => `https://fal.test/${n}.mp4`));
    const [row] = await db.select().from(videos).where(eq(videos.id, film.id));
    expect(row!.status).toBe('ready');
  });

  it('tells the writer what film it is, who it is about and which language it is in', async () => {
    const { film, cast } = await seedOrder(db, { locale: 'he' });
    const write = async (change: Partial<typeof videos.$inferInsert>) => {
      await db
        .update(videos)
        .set({ status: 'draft', inputText: 'He is late to everything', ...change })
        .where(eq(videos.id, film.id));
      await db.insert(generationJobs).values({ videoId: film.id, step: 'script' });
      const { steps, written } = fakes();
      await runJob(db, await claim(), steps);
      return written[0]!;
    };
    expect(await write({})).toMatchObject({
      kind: 'birthday',
      scenes: 3,
      star: { displayName: cast[0]!.displayName, inCast: true },
      orderName: 'Dani B',
      locale: 'he',
    });
    // A birthday film is named after its star, so the name is known even without them.
    expect((await write({ starMemberId: null })).star).toEqual({
      displayName: 'Dani B',
      inCast: false,
    });
    expect((await write({ kind: 'loser', scenes: 1 })).star).toEqual({
      displayName: null,
      inCast: false,
    });
  });

  it('still counts what an order cost after it and its jobs are deleted', async () => {
    const { film, order } = await seedOrder(db);
    await queueTakes(db, film);
    const before = await spentInLastDay(db);
    const { steps } = fakes();
    await runJob(db, await claim(), steps);
    // The second take is still being filmed when everything goes.
    const { steps: slow } = fakes({
      generateVideo: async (req) => {
        await req.onSubmitted?.('req_slow');
        expect((await spentInLastDay(db)) - before).toBeGreaterThan(1.5);
        await db.delete(users).where(eq(users.id, order.userId!));
        return { videoUrl: 'https://fal.test/2.mp4', costUsd: 0.75, model: 'm', requestId: 'r' };
      },
    });
    await runJob(db, await claim(), slow);
    expect(await claimNextJob(db)).toBeNull();
    // Two takes and two checks of the words.
    expect((await spentInLastDay(db)) - before).toBeCloseTo(1.52);
  });

  it('counts a take from before the log once, when it is resumed and when it is done', async () => {
    const { film } = await seedOrder(db);
    const before = await spentInLastDay(db);
    // Left by a worker without the log: fal has the take, and nothing was written down.
    await db
      .insert(generationJobs)
      .values({ videoId: film.id, step: 'video', requestId: 'req_old', attempts: 1 });
    expect((await spentInLastDay(db)) - before).toBeCloseTo(0.75);
    const { steps } = fakes();
    await runJob(db, await claim(), steps);
    expect((await spentInLastDay(db)) - before).toBeCloseTo(0.76);
  });

  it('writes a row for every paid call, saying whether the work was paid', async () => {
    const mark = async (provider: 'paypal' | 'test') => {
      await db.delete(providerSpend);
      await clearJobs(db);
      const { film } = await seedOrder(db, { provider });
      await db.insert(generationJobs).values({ videoId: film.id, step: 'video' });
      const { steps } = fakes();
      await runJob(db, await claim(), steps);
      const rows = await db.select().from(providerSpend).orderBy(providerSpend.amountUsd);
      return rows.map((r) => [Number(r.amountUsd), r.paid]);
    };
    expect(await mark('paypal')).toEqual([
      [0.01, true],
      [0.75, true],
    ]);
    expect(await mark('test')).toEqual([
      [0.01, false],
      [0.75, false],
    ]);
  });

  it('counts an answer that was paid for but could not be used', async () => {
    const { film } = await seedOrder(db);
    await db
      .update(videos)
      .set({ status: 'draft', inputText: 'notes' })
      .where(eq(videos.id, film.id));
    await db.insert(generationJobs).values({ videoId: film.id, step: 'script' });
    const before = await spentInLastDay(db);
    const { steps } = fakes({
      writeScript: async () => {
        throw new UnusableScriptError('beats with a gap', 0.12);
      },
    });
    await runJob(db, await claim(), steps);
    expect((await spentInLastDay(db)) - before).toBeCloseTo(0.12);
  });

  it('never starts a take once told to stop, but still collects a paid one', async () => {
    const { film } = await seedOrder(db);
    await queueTakes(db, film);
    const { steps, requests } = fakes({ stopping: () => true });
    const job = await claim();
    await expect(steps.video(job)).rejects.toBeInstanceOf(WorkerStoppingError);
    expect(requests).toHaveLength(0);
    await steps.video({ ...job, requestId: 'req_paid' });
    expect(requests).toHaveLength(1);
  });

  it('does not pay for a take whose film ended while its words were checked', async () => {
    const { film } = await seedOrder(db);
    await queueTakes(db, film);
    const { steps, requests } = fakes({
      moderateScript: async () => {
        await db.update(videos).set({ status: 'failed' }).where(eq(videos.id, film.id));
        return safe;
      },
    });
    await runJob(db, await claim(), steps);
    expect(requests).toHaveLength(0);
    const finish = await db
      .select()
      .from(generationJobs)
      .where(and(eq(generationJobs.videoId, film.id), eq(generationJobs.step, 'finish')));
    expect(finish).toHaveLength(0);
  });
});
