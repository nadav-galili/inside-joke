import { generationJobs, orders, users, videos, type Db } from '@insidejoke/db';
import { and, eq, sql } from 'drizzle-orm';

export type ClaimedJob = typeof generationJobs.$inferSelect;

/**
 * Paying customers' work: every job of a web order, filming and finishing a bought video, and
 * scripts for someone holding a credit. An order from the pretend payment page brought no money,
 * so it counts as free: that page must not be a way around the spend breaker.
 */
export const isPaidWork = sql`exists (
  select 1 from ${videos}
  join ${users} on ${users.id} = ${videos.creatorId}
  left join ${orders} on ${orders.id} = ${videos.orderId}
  where ${videos.id} = ${generationJobs.videoId} and (
    ${orders.provider} <> 'test'
    or (${orders.id} is null and ${generationJobs.step} in ('video', 'finish') and not ${videos.watermarked})
    or (${orders.id} is null and ${generationJobs.step} = 'script' and ${users.videoCredits} > 0)
  )
)`;

/** One claim in this many takes the longest-waiting job, paid or not, so free ones never starve. */
const FAIR_EVERY = 4;
/** The turn a worker gives its nth claim. */
export const isFairTurn = (n: number) => n % FAIR_EVERY === 0;

/**
 * Takes a due job and marks it running: paying customers' first, then the longest-waiting. With
 * `fair` only the wait counts. `SKIP LOCKED` lets several workers poll the same table without two
 * of them taking one job. The row is read back through Drizzle so its timestamps come back as
 * dates, not the strings a raw query returns.
 *
 * With `paidOnly`, only paying customers' work is taken. That is what the spend breaker keeps going.
 */
export async function claimNextJob(
  db: Db,
  { paidOnly = false, fair = false }: { paidOnly?: boolean; fair?: boolean } = {},
): Promise<ClaimedJob | null> {
  const paidFilter = paidOnly ? sql`and ${isPaidWork}` : sql``;
  const paidFirst = fair || paidOnly ? sql`` : sql`${isPaidWork} desc,`;
  const claimed = await db.execute<{ id: string }>(sql`
    update ${generationJobs}
    set status = 'running', attempts = attempts + 1, updated_at = now()
    where id = (
      select id from ${generationJobs}
      where status = 'queued' and run_after <= now() ${paidFilter}
      order by ${paidFirst} run_after
      for update skip locked
      limit 1
    )
    returning id
  `);
  const id = claimed[0]?.id;
  if (!id) return null;
  const [job] = await db.select().from(generationJobs).where(eq(generationJobs.id, id));
  return job ?? null;
}

/** How often a running job is touched, so the reaper can tell it from an orphan. */
export const HEARTBEAT_MS = 30_000;
/** A running job untouched this long lost its worker: a few missed heartbeats, to allow for lag. */
export const STALE_AFTER_SECONDS = 120;
/** How often a worker looks for jobs a stopped worker left running. */
export const REAP_MS = 60_000;

/**
 * Matches the job only while this run still owns it: running, at this attempt. If the job was
 * requeued because its worker looked dead, the old run's late writes must not count.
 */
export const ownedByRun = (job: Pick<ClaimedJob, 'id' | 'attempts'>) =>
  and(
    eq(generationJobs.id, job.id),
    eq(generationJobs.status, 'running'),
    eq(generationJobs.attempts, job.attempts),
  );

/** Marks the job as alive. The database's clock, like the reaper's, so worker clock skew is moot. */
export async function touchJob(db: Db, job: Pick<ClaimedJob, 'id' | 'attempts'>) {
  await db
    .update(generationJobs)
    .set({ updatedAt: sql`now()` })
    .where(ownedByRun(job));
}

/**
 * Puts back jobs whose worker stopped mid-way (a redeploy or a crash). A live worker touches its
 * job every `HEARTBEAT_MS`, so a running job that hasn't been touched for longer is orphaned. Its
 * `request_id` stays, so a video step resumes the take it already paid for.
 */
export async function requeueStaleJobs(db: Db, staleAfterSeconds: number): Promise<string[]> {
  const requeued = await db.execute<{ id: string }>(sql`
    update ${generationJobs}
    set status = 'queued', run_after = now(), updated_at = now()
    where status = 'running' and updated_at < now() - make_interval(secs => ${staleAfterSeconds})
    returning id
  `);
  return requeued.map((r) => r.id);
}
