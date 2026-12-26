import { createLimiter } from './limiter.ts';

export const DEFAULT_CONCURRENCY = 4;
/** Each job may hold a database connection, and the client opens at most 10. */
const MAX_CONCURRENCY = 16;

/** How many jobs run at once, from `WORKER_CONCURRENCY`; a value that makes no sense is ignored. */
export function workerConcurrency(value = process.env.WORKER_CONCURRENCY): number {
  const n = Number(value);
  if (!value || !Number.isInteger(n) || n < 1) return DEFAULT_CONCURRENCY;
  return Math.min(n, MAX_CONCURRENCY);
}

type PoolOptions<Job> = {
  concurrency: number;
  /** The next job, or null when there is nothing to do right now. */
  claim: () => Promise<Job | null>;
  run: (job: Job) => Promise<void>;
  /** A claim or a job that threw. The pool goes on: other jobs are in the middle of paid takes. */
  onError: (e: unknown) => void;
  /** How long to sleep when the queue is empty. */
  idleMs: number;
};

/**
 * Runs up to `concurrency` jobs side by side until `stop`, which stops claiming at once and waits
 * up to `graceMs` for the jobs already running. It says how many it left behind.
 */
export function startPool<Job>({ concurrency, claim, run, onError, idleMs }: PoolOptions<Job>) {
  let stopping = false;
  let wake = () => {};
  const stopped = new Promise<void>((resolve) => (wake = resolve));
  let running = 0;
  // Slots that wake together ask one at a time, so an idle worker costs one query, not a burst.
  const oneAtATime = createLimiter(1);

  async function slot() {
    while (!stopping) {
      let job: Job | null = null;
      try {
        job = await oneAtATime(async () => (stopping ? null : claim()));
      } catch (e) {
        onError(e);
      }
      if (!job) {
        await pause(idleMs, stopped);
        continue;
      }
      running++;
      try {
        await run(job);
      } catch (e) {
        onError(e);
      } finally {
        running--;
      }
    }
  }
  const slots = Promise.all(Array.from({ length: concurrency }, slot));

  return {
    get stopping() {
      return stopping;
    },
    async stop(graceMs: number): Promise<number> {
      stopping = true;
      wake();
      await pause(graceMs, slots);
      return running;
    },
  };
}

/** Waits `ms`, or less if `early` settles first. */
async function pause(ms: number, early: Promise<unknown>) {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([early, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]);
  clearTimeout(timer);
}
