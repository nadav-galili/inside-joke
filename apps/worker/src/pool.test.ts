import { describe, expect, it } from 'vitest';
import { createLimiter } from './limiter.ts';
import { DEFAULT_CONCURRENCY, startPool, workerConcurrency } from './pool.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('workerConcurrency', () => {
  it('stays within sane bounds', () => {
    expect(workerConcurrency('8')).toBe(8);
    expect(workerConcurrency('500')).toBe(16);
    for (const bad of [undefined, '', '0', '-2', '2.5', 'many']) {
      expect(workerConcurrency(bad)).toBe(DEFAULT_CONCURRENCY);
    }
  });
});

describe('createLimiter', () => {
  it('never runs more than its limit, and a failure frees its place', async () => {
    const limited = createLimiter(2);
    let running = 0;
    let most = 0;
    const results = await Promise.allSettled(
      Array.from({ length: 7 }, (_, i) =>
        limited(async () => {
          most = Math.max(most, ++running);
          await wait(5);
          running--;
          if (i % 2) throw new Error('boom');
          return i;
        }),
      ),
    );
    expect(most).toBe(2);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(4);
  });
});

describe('startPool', () => {
  /** A pool over a list of jobs, each running until its `finish` is called. */
  function poolOf(jobs: string[], concurrency: number) {
    const running = new Map<string, () => void>();
    const errors: unknown[] = [];
    const pool = startPool({
      concurrency,
      claim: async () => jobs.shift() ?? null,
      run: async (job: string) => {
        if (job === 'broken') throw new Error('broken');
        await new Promise<void>((resolve) => running.set(job, resolve));
        running.delete(job);
      },
      onError: (e) => errors.push(e),
      idleMs: 5,
    });
    return { pool, running, errors };
  }

  it('runs jobs side by side up to its limit, and goes on after one that throws', async () => {
    const { pool, running, errors } = poolOf(['broken', 'a', 'b', 'c'], 2);
    await wait(20);
    expect([...running.keys()]).toEqual(['a', 'b']);
    expect(errors).toHaveLength(1);
    running.get('a')!();
    await wait(20);
    expect([...running.keys()]).toEqual(['b', 'c']);
    for (const finish of running.values()) finish();
    expect(await pool.stop(1000)).toBe(0);
  });

  it('claims nothing after stop, and leaves a job that outlasts the grace', async () => {
    const jobs = ['quick', 'take'];
    const { pool, running } = poolOf(jobs, 2);
    await wait(20);
    jobs.push('late');
    const stopped = pool.stop(50);
    expect(pool.stopping).toBe(true);
    running.get('quick')!();
    expect(await stopped).toBe(1);
    expect(jobs).toEqual(['late']);
    expect([...running.keys()]).toEqual(['take']);
  });

  it('stops at once when idle', async () => {
    const pool = startPool({
      concurrency: 3,
      claim: async () => null,
      run: async () => {},
      onError: () => {},
      idleMs: 60_000,
    });
    await wait(10);
    const before = Date.now();
    expect(await pool.stop(30_000)).toBe(0);
    expect(Date.now() - before).toBeLessThan(500);
  });
});
