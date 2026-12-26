import { generationJobs, orders, users, videos } from '@insidejoke/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { claimNextJob } from './claim.ts';
import type { OrderNews } from './order-mail.ts';
import { ScriptRefusedError } from './providers/script-writer.ts';
import { MAX_ATTEMPTS, runJob } from './run-job.ts';
import { ConsentWithdrawnError, WorkerStoppingError, type StepHandler } from './steps.ts';
import { clearJobs, testDb, testDbUrl } from './test/fixtures.ts';
import { queueTakes, seedOrder } from './test/orders.ts';

const ok: StepHandler = async () => ({ output: { ok: true }, costUsd: 0.75 });
const handlers = { script: ok, video: ok, finish: ok };
const boom: StepHandler = async () => {
  throw new Error('provider down');
};

describe.skipIf(!testDbUrl)('films of a web order', () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  let mails: OrderNews[];
  let pushes: string[];
  beforeAll(async () => {
    db = await testDb();
  });
  beforeEach(async () => {
    await clearJobs(db);
    mails = [];
    pushes = [];
  });

  const run = (job: Parameters<typeof runJob>[1], own: Partial<typeof handlers> = {}) =>
    runJob(
      db,
      job,
      { ...handlers, ...own },
      async (_id, outcome) => void pushes.push(outcome),
      async (_order, news) => void mails.push(news),
    );
  const claim = async () => (await claimNextJob(db))!;
  const film = async (id: string) => (await db.select().from(videos).where(eq(videos.id, id)))[0]!;
  const order = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!;
  const finishJobs = (id: string) =>
    db
      .select()
      .from(generationJobs)
      .where(and(eq(generationJobs.videoId, id), eq(generationJobs.step, 'finish')));

  it('joins a film once, after its last take, and delivers the order', async () => {
    const seeded = await seedOrder(db);
    await queueTakes(db, seeded.film);
    for (let left = 2; left >= 0; left--) {
      expect(await finishJobs(seeded.film.id)).toHaveLength(0);
      await run(await claim());
    }
    expect((await film(seeded.film.id)).status).toBe('generating');
    expect(await finishJobs(seeded.film.id)).toHaveLength(1);
    await run(await claim());
    expect(await film(seeded.film.id)).toMatchObject({ status: 'ready', costUsd: '3.0000' });
    expect((await order(seeded.order.id)).deliveredAt).not.toBeNull();
    expect(mails).toEqual([{ outcome: 'delivered' }]);
    expect(pushes).toEqual([]);
    expect(await claimNextJob(db)).toBeNull();
  });

  it('queues exactly one finish when the last takes end at the same moment', async () => {
    // Several rounds: a race that is only lost now and then must not pass by luck.
    for (let round = 0; round < 8; round++) {
      await clearJobs(db);
      const seeded = await seedOrder(db);
      await queueTakes(db, seeded.film);
      const jobs = [await claim(), await claim(), await claim()];
      let arrived = 0;
      let open = () => {};
      const gate = new Promise<void>((resolve) => (open = resolve));
      const together: StepHandler = async (job) => {
        if (++arrived === jobs.length) open();
        await gate;
        return ok(job);
      };
      await Promise.all(jobs.map((job) => run(job, { video: together })));
      expect(await finishJobs(seeded.film.id)).toHaveLength(1);
      expect((await film(seeded.film.id)).costUsd).toBe('2.2500');
    }
  });

  it('delivers once when the last films of a pack end at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      await clearJobs(db);
      mails = [];
      const seeded = await seedOrder(db, { product: 'league_awards' });
      await db
        .insert(generationJobs)
        .values(seeded.films.map((f) => ({ videoId: f.id, step: 'finish' as const })));
      const jobs = [await claim(), await claim(), await claim()];
      await Promise.all(jobs.map((job) => run(job)));
      expect(mails).toEqual([{ outcome: 'delivered' }]);
      expect((await order(seeded.order.id)).deliveredAt).not.toBeNull();
    }
  });

  it('is not delivered while a film of the pack is missing, and keeps its first date', async () => {
    const seeded = await seedOrder(db, { product: 'league_awards' });
    const [champion, loser, trade] = seeded.films;
    const finish = async (id: string) => {
      await db.insert(generationJobs).values({ videoId: id, step: 'finish' });
      await run(await claim());
    };
    await finish(champion!.id);
    await finish(loser!.id);
    expect((await order(seeded.order.id)).deliveredAt).toBeNull();
    expect(mails).toEqual([]);
    await finish(trade!.id);
    const first = (await order(seeded.order.id)).deliveredAt;
    expect(first).not.toBeNull();
    // One was taken down and made again.
    await db.update(videos).set({ status: 'generating' }).where(eq(videos.id, loser!.id));
    await finish(loser!.id);
    expect((await order(seeded.order.id)).deliveredAt).toEqual(first);
    expect(mails).toHaveLength(2);
  });

  it('fails once for good, whatever its other takes do afterwards', async () => {
    const seeded = await seedOrder(db);
    await queueTakes(db, seeded.film);
    await db.update(generationJobs).set({ attempts: MAX_ATTEMPTS - 1 });
    const [first, second] = [await claim(), await claim()];
    // The second take is being filmed while the first one gives up.
    await run(second, {
      video: async (job) => {
        await run(first, { video: boom });
        return ok(job);
      },
    });
    const after = await film(seeded.film.id);
    expect(after.status).toBe('failed');
    // What the second take cost is still on the books.
    expect(after.costUsd).toBe('0.7500');
    // The third was still queued: it is dropped, not filmed, and nothing is joined.
    expect(await claimNextJob(db)).toBeNull();
    expect(await finishJobs(seeded.film.id)).toHaveLength(0);
    expect(mails).toEqual([{ outcome: 'failed', kind: 'birthday', reason: 'other' }]);
    expect(pushes).toEqual([]);
    const [buyer] = await db.select().from(users).where(eq(users.id, seeded.order.userId!));
    expect(buyer!.videoCredits).toBe(0);
  });

  it('says so once when two takes give up together', async () => {
    const seeded = await seedOrder(db);
    await queueTakes(db, seeded.film);
    const jobs = [await claim(), await claim()];
    const withdrawn: StepHandler = async () => {
      throw new ConsentWithdrawnError('someone');
    };
    await Promise.all(jobs.map((job) => run(job, { video: withdrawn })));
    expect(mails).toEqual([{ outcome: 'failed', kind: 'birthday', reason: 'consent' }]);
  });

  it('emails the buyer when the script itself is refused', async () => {
    const seeded = await seedOrder(db);
    await db.update(videos).set({ status: 'draft' }).where(eq(videos.id, seeded.film.id));
    await db.insert(generationJobs).values({ videoId: seeded.film.id, step: 'script' });
    await run(await claim(), {
      script: async () => {
        throw new ScriptRefusedError('no');
      },
    });
    expect((await film(seeded.film.id)).status).toBe('failed');
    expect(mails).toEqual([{ outcome: 'failed', kind: 'birthday', reason: 'content' }]);
  });

  it('stops spending once the order is refunded, without an email', async () => {
    const seeded = await seedOrder(db);
    await queueTakes(db, seeded.film);
    const refund = () =>
      db.update(orders).set({ status: 'refunded' }).where(eq(orders.id, seeded.order.id));
    // The refund comes while the first take is being filmed.
    await run(await claim(), {
      video: async (job) => {
        await refund();
        return ok(job);
      },
    });
    let ran = 0;
    const count: StepHandler = async (job) => {
      ran++;
      return ok(job);
    };
    for (let job; (job = await claimNextJob(db));) await run(job, { video: count, finish: count });
    expect(ran).toBe(0);
    expect((await film(seeded.film.id)).status).toBe('failed');
    expect(mails).toEqual([]);
  });

  it('leaves a take it had no time to start for the next worker', async () => {
    const seeded = await seedOrder(db);
    await queueTakes(db, seeded.film);
    const job = await claim();
    await run(job, {
      video: async () => {
        throw new WorkerStoppingError();
      },
    });
    const [after] = await db.select().from(generationJobs).where(eq(generationJobs.id, job.id));
    expect(after!.status).toBe('running');
    expect((await film(seeded.film.id)).status).toBe('paid');
  });
});
