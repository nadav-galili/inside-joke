import { generationJobs, oneDayAgo, type Db } from '@insidejoke/db';
import { gt, sql } from 'drizzle-orm';
import { TAKE_COST_USD } from './providers/video-generator.ts';

/** What the worker may spend on AI providers in any 24 hours before it stops taking free jobs. */
export const DEFAULT_DAILY_SPEND_LIMIT_USD = 50;
/**
 * Past this it takes no jobs at all, paid ones included. Real sales shouldn't get near it; a bug
 * that films the same thing over and over would. Raise it as the shop grows.
 */
export const DEFAULT_HARD_DAILY_SPEND_LIMIT_USD = 500;
/** How often the worker re-adds the day's spend. */
export const BUDGET_CHECK_MS = 60_000;
/** The share of a limit at which someone is told, while there is still time to act. */
const WARN_AT = 0.8;

/**
 * USD spent in the last 24 hours. Finished steps count at what they reported. A take that is still
 * being filmed, or whose job failed after fal accepted it, is paid for too, so every video job
 * holding a request counts, one per scene.
 */
export async function spentInLastDay(db: Db): Promise<number> {
  const [row] = await db
    .select({
      usd: sql<string | null>`sum(case
        when ${generationJobs.status} = 'done' then ${generationJobs.costUsd}
        when ${generationJobs.step} = 'video' and ${generationJobs.requestId} is not null
          then ${TAKE_COST_USD}::numeric
        else 0 end)`,
    })
    .from(generationJobs)
    .where(gt(generationJobs.updatedAt, oneDayAgo));
  return Number(row?.usd ?? 0);
}

const usdFrom = (value: string | undefined, fallback: number): number => {
  const limit = Number(value);
  return value && Number.isFinite(limit) && limit >= 0 ? limit : fallback;
};

/** The limit from `DAILY_SPEND_LIMIT_USD`, or the default when it is unset or not a number. */
export const dailySpendLimit = (value = process.env.DAILY_SPEND_LIMIT_USD) =>
  usdFrom(value, DEFAULT_DAILY_SPEND_LIMIT_USD);

/** The ceiling from `HARD_DAILY_SPEND_LIMIT_USD`, or the default. */
export const hardDailySpendLimit = (value = process.env.HARD_DAILY_SPEND_LIMIT_USD) =>
  usdFrom(value, DEFAULT_HARD_DAILY_SPEND_LIMIT_USD);

/** How far the day's spend has gone, from fine to nothing runs at all. */
const LEVELS = ['ok', 'warning', 'paid_only', 'hard_warning', 'stopped'] as const;
export type BudgetLevel = (typeof LEVELS)[number];

export function budgetLevel(spent: number, limits: { daily: number; hard: number }): BudgetLevel {
  if (spent >= limits.hard) return 'stopped';
  if (spent >= limits.daily) {
    return spent >= limits.hard * WARN_AT ? 'hard_warning' : 'paid_only';
  }
  return spent >= limits.daily * WARN_AT ? 'warning' : 'ok';
}

const MEANING: Record<BudgetLevel, string> = {
  ok: 'back under the daily limit',
  warning: 'close to the daily limit',
  paid_only: 'over the daily limit, only paid work runs',
  hard_warning: 'close to the hard limit, where paid work stops too',
  stopped: 'over the hard limit, nothing runs',
};

/**
 * A circuit breaker on provider spend. Past the daily limit the worker only does paying customers'
 * work (see `claimNextJob`) and leaves other scripts and free videos queued, so a flood of
 * sign-ups can't run up fal and Anthropic. Past the hard limit everything waits. The rest resumes
 * as the 24-hour window moves on. `report` hears about each step up, once.
 */
export function createBudgetGuard(
  limits: { daily: number; hard: number },
  report: (message: string, severity: 'warning' | 'fatal') => void,
) {
  let level: BudgetLevel = 'ok';
  return {
    get level() {
      return level;
    },
    get paidOnly() {
      return level === 'paid_only' || level === 'hard_warning';
    },
    get stopped() {
      return level === 'stopped';
    },
    update(spent: number) {
      const next = budgetLevel(spent, limits);
      if (next === level) return;
      const message =
        `worker spend: ${MEANING[next]} ($${spent.toFixed(2)} in 24h, ` +
        `limits $${limits.daily} and $${limits.hard})`;
      const worse = LEVELS.indexOf(next) > LEVELS.indexOf(level);
      level = next;
      if (!worse) console.warn(message);
      else report(message, next === 'paid_only' || next === 'stopped' ? 'fatal' : 'warning');
    },
  };
}
