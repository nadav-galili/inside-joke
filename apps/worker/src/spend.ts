import { generationJobs, oneDayAgo, providerSpend, type Db } from '@insidejoke/db';
import { and, eq, gt, sql } from 'drizzle-orm';
import { isPaidWork, ownedByRun, type ClaimedJob } from './claim.ts';
import { TAKE_COST_USD } from './providers/video-generator.ts';

/** Writes down what one step pays the AI providers, call by call, as soon as it is owed. */
export type SpendLog = {
  /** One paid call. Free ones are not worth a row. */
  spent(usd: number): Promise<void>;
  /** fal accepted a take: it is paid for from here on, and its request is kept to resume it. */
  takeAccepted(requestId: string): Promise<void>;
};

/**
 * Opens the log for one run of a job. Whether the work is paid is read now, because the order may
 * be gone by the time a call returns. A job from before the log, or from a worker without it,
 * brings the take it already paid for.
 */
export async function openSpendLog(db: Db, job: ClaimedJob): Promise<SpendLog> {
  const [row] = await db
    .select({ paid: sql<boolean>`${isPaidWork}` })
    .from(generationJobs)
    .where(eq(generationJobs.id, job.id));
  const paid = row?.paid ?? false;
  const entry = (usd: number) => ({ amountUsd: String(usd), paid });
  await db.transaction(async (tx) => {
    const marked = await tx
      .update(generationJobs)
      .set({ spendLogged: true })
      .where(and(ownedByRun(job), eq(generationJobs.spendLogged, false)))
      .returning({ requestId: generationJobs.requestId });
    if (job.step === 'video' && marked[0]?.requestId) {
      await tx.insert(providerSpend).values(entry(TAKE_COST_USD));
    }
  });
  return {
    async spent(usd) {
      if (usd > 0) await db.insert(providerSpend).values(entry(usd));
    },
    async takeAccepted(requestId) {
      await db.transaction(async (tx) => {
        // Logged even when the job is no longer ours, or gone: fal charges for the take either way.
        await tx.insert(providerSpend).values(entry(TAKE_COST_USD));
        await tx.update(generationJobs).set({ requestId }).where(ownedByRun(job));
      });
    },
  };
}

/**
 * USD spent in the last 24 hours, from the log, which outlives deleted orders and accounts. A take
 * is in it from the moment fal accepts it, so takes being filmed count, and so does one that fails
 * afterwards. Jobs without a log yet are added from their own row: finished ones at what they
 * reported, and takes that hold a request at the price of a take.
 */
export async function spentInLastDay(db: Db): Promise<number> {
  const [row] = await db.execute<{ usd: string }>(sql`
    select (
      select coalesce(sum(${providerSpend.amountUsd}), 0)
      from ${providerSpend} where ${providerSpend.at} > ${oneDayAgo}
    ) + (
      select coalesce(sum(case
        when ${eq(generationJobs.status, 'done')} then ${generationJobs.costUsd}
        when ${generationJobs.step} = 'video' and ${generationJobs.requestId} is not null
          then ${TAKE_COST_USD}::numeric
        else 0 end), 0)
      from ${generationJobs}
      where not ${generationJobs.spendLogged} and ${gt(generationJobs.updatedAt, oneDayAgo)}
    ) as usd
  `);
  return Number(row?.usd ?? 0);
}
