import { generationJobs, users, videos } from '@insidejoke/db';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { claimNextJob } from './claim.ts';
import {
  budgetLevel,
  createBudgetGuard,
  DEFAULT_DAILY_SPEND_LIMIT_USD,
  DEFAULT_HARD_DAILY_SPEND_LIMIT_USD,
  dailySpendLimit,
  hardDailySpendLimit,
} from './budget.ts';
import { spentInLastDay } from './spend.ts';
import { clearJobs, clearSpend, seedVideo, testDb, testDbUrl } from './test/fixtures.ts';

describe('dailySpendLimit', () => {
  it('reads the limit and falls back to the default', () => {
    expect(dailySpendLimit('120')).toBe(120);
    expect(dailySpendLimit('0')).toBe(0);
    expect(dailySpendLimit(undefined)).toBe(DEFAULT_DAILY_SPEND_LIMIT_USD);
    expect(dailySpendLimit('')).toBe(DEFAULT_DAILY_SPEND_LIMIT_USD);
    expect(dailySpendLimit('lots')).toBe(DEFAULT_DAILY_SPEND_LIMIT_USD);
    expect(dailySpendLimit('-5')).toBe(DEFAULT_DAILY_SPEND_LIMIT_USD);
  });
});

describe('the spend breaker', () => {
  const limits = { daily: 50, hard: 500 };

  it('has a hard ceiling of its own', () => {
    expect(hardDailySpendLimit(undefined)).toBe(DEFAULT_HARD_DAILY_SPEND_LIMIT_USD);
    expect(hardDailySpendLimit('900')).toBe(900);
  });

  it('warns at 80% of each limit, then keeps paid work only, then stops everything', () => {
    const levels = [39.99, 40, 50, 399, 400, 500].map((spent) => budgetLevel(spent, limits));
    expect(levels).toEqual(['ok', 'warning', 'paid_only', 'paid_only', 'hard_warning', 'stopped']);
  });

  it('reports each step up once, and goes back down quietly', () => {
    const reports: string[] = [];
    const guard = createBudgetGuard(limits, (_message, severity) => reports.push(severity));
    for (const spent of [10, 41, 42]) guard.update(spent);
    expect(reports).toEqual(['warning']);
    expect([guard.paidOnly, guard.stopped]).toEqual([false, false]);
    guard.update(51);
    expect([guard.paidOnly, guard.stopped]).toEqual([true, false]);
    guard.update(501);
    expect(guard.stopped).toBe(true);
    guard.update(20);
    expect([guard.paidOnly, guard.stopped]).toEqual([false, false]);
    expect(reports).toEqual(['warning', 'fatal', 'fatal']);
  });
});

describe.skipIf(!testDbUrl)('spentInLastDay', () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  beforeAll(async () => {
    db = await testDb();
  });
  beforeEach(async () => {
    await clearJobs(db);
    await clearSpend(db);
  });

  it('adds up the finished steps of the last 24 hours only', async () => {
    const { video } = await seedVideo(db);
    const dayAndABitAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await db.insert(generationJobs).values([
      { videoId: video.id, step: 'script', status: 'done', costUsd: '0.30' },
      { videoId: video.id, step: 'video', status: 'done', costUsd: '0.75' },
      { videoId: video.id, step: 'video', status: 'queued', costUsd: '0' },
      { videoId: video.id, step: 'video', status: 'done', costUsd: '9', updatedAt: dayAndABitAgo },
    ]);
    expect(await spentInLastDay(db)).toBeCloseTo(1.05);
  });

  it('counts every take fal was asked for, finished or not', async () => {
    const { video } = await seedVideo(db);
    const take = { videoId: video.id, step: 'video' as const };
    await db.insert(generationJobs).values([
      { ...take, scene: 0, status: 'done', costUsd: '0.75', requestId: 'a' },
      { ...take, scene: 1, status: 'running', requestId: 'b' },
      { ...take, scene: 2, status: 'failed', requestId: 'c' },
      { ...take, scene: 2, status: 'running' },
    ]);
    expect(await spentInLastDay(db)).toBeCloseTo(2.25);
  });

  it('is zero with nothing done', async () => {
    expect(await spentInLastDay(db)).toBe(0);
  });
});

describe.skipIf(!testDbUrl)('claimNextJob while over budget', () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  beforeAll(async () => {
    db = await testDb();
  });
  beforeEach(async () => {
    await clearJobs(db);
  });

  it("only takes paying customers' work", async () => {
    const free = (await seedVideo(db)).video;
    const bought = (await seedVideo(db)).video;
    const credited = (await seedVideo(db)).video;
    await db.update(videos).set({ watermarked: false }).where(eq(videos.id, bought.id));
    await db.update(users).set({ videoCredits: 1 }).where(eq(users.id, credited.creatorId));
    await db.insert(generationJobs).values([
      { videoId: free.id, step: 'script' },
      { videoId: free.id, step: 'video' },
      { videoId: bought.id, step: 'finish' },
      { videoId: credited.id, step: 'script' },
    ]);
    const taken = [];
    for (let job; (job = await claimNextJob(db, { paidOnly: true }));) {
      taken.push([job.videoId, job.step]);
    }
    expect(taken).toEqual(
      expect.arrayContaining([
        [bought.id, 'finish'],
        [credited.id, 'script'],
      ]),
    );
    expect(taken).toHaveLength(2);
    expect(await claimNextJob(db)).not.toBeNull();
  });
});
