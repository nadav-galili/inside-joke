import { createDb } from '@insidejoke/db';
import { resendMailer } from '@insidejoke/shared';
import * as Sentry from '@sentry/node';
import {
  BUDGET_CHECK_MS,
  createBudgetGuard,
  dailySpendLimit,
  hardDailySpendLimit,
} from './budget.ts';
import {
  claimNextJob,
  isFairTurn,
  REAP_MS,
  requeueStaleJobs,
  STALE_AFTER_SECONDS,
} from './claim.ts';
import { expoNotify } from './notify.ts';
import { missingMailSettings, orderMailer } from './order-mail.ts';
import { startPool, workerConcurrency } from './pool.ts';
import { claudeModerator, claudeScriptModerator } from './providers/moderator.ts';
import { claudeScriptWriter } from './providers/script-writer.ts';
import { falVideoGenerator } from './providers/video-generator.ts';
import { sweepOrders } from './retention-orders.ts';
import { sweepExpiredData } from './retention.ts';
import { runJob } from './run-job.ts';
import { waitForSchema } from './schema-wait.ts';
import { spentInLastDay } from './spend.ts';
import { createSteps } from './steps.ts';
import { r2Storage } from './storage.ts';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

if (process.env.SENTRY_DSN) Sentry.init({ dsn: process.env.SENTRY_DSN });

const db = createDb(required('DATABASE_URL'));
// The Anthropic client reads ANTHROPIC_API_KEY itself; fail at start rather than on the first job.
required('ANTHROPIC_API_KEY');
const storage = r2Storage({
  accountId: required('R2_ACCOUNT_ID'),
  bucket: required('R2_BUCKET'),
  accessKeyId: required('R2_ACCESS_KEY_ID'),
  secretAccessKey: required('R2_SECRET_ACCESS_KEY'),
});
const steps = createSteps(db, {
  writeScript: claudeScriptWriter(),
  generateVideo: falVideoGenerator(required('FAL_KEY')),
  moderate: claudeModerator(),
  moderateScript: claudeScriptModerator(),
  storage,
  stopping: () => pool.stopping,
});
const notify = expoNotify(db);
const mailBuyer = orderMailer(
  resendMailer({ apiKey: process.env.RESEND_API_KEY, from: process.env.MAIL_FROM }),
  process.env.PUBLIC_URL,
);
const noMail = missingMailSettings(process.env);
if (noMail) console.warn(noMail);
/** How long to sleep when the queue is empty. */
const IDLE_MS = 2000;
/** How often expired personal data and unused files are deleted. */
const SWEEP_EVERY_MS = 60 * 60 * 1000;
/**
 * How long the jobs already running get after SIGTERM. Railway kills the process
 * `drainingSeconds` (railway.json; 0 unless set) after it, so this must stay under that.
 */
const SHUTDOWN_GRACE_MS = 25_000;

const reportError = (task: string) => (e: unknown) => {
  console.error(`${task} failed`, e);
  Sentry.captureException(e, { tags: { task } });
};

/** Runs a chore now, and again `everyMs` after each time it ends. A failure waits for its turn. */
async function every(everyMs: number, task: string, chore: () => Promise<void>) {
  await chore().catch(reportError(task));
  setTimeout(() => void every(everyMs, task, chore), everyMs);
}

const limits = { daily: dailySpendLimit(), hard: hardDailySpendLimit() };
const budget = createBudgetGuard(limits, (message, severity) => {
  console.error(message);
  Sentry.captureMessage(message, severity);
});
// Until the pool runs there is nothing to finish; without a handler, PID 1 would ignore SIGTERM.
const exitAtOnce = () => process.exit(0);
process.on('SIGTERM', exitAtOnce);
await waitForSchema(db);
console.log(`worker spend limits: $${limits.daily} a day, $${limits.hard} hard`);
// Awaited, so nothing is claimed before the day's spend is known.
await every(BUDGET_CHECK_MS, 'budget', async () => budget.update(await spentInLastDay(db)));
void every(REAP_MS, 'reaper', async () => {
  const requeued = await requeueStaleJobs(db, STALE_AFTER_SECONDS);
  if (requeued.length > 0)
    console.warn(`requeued jobs a stopped worker left: ${requeued.join(', ')}`);
});
void every(SWEEP_EVERY_MS, 'order retention', async () => {
  console.log('order retention sweep', await sweepOrders(db, storage));
});
void every(SWEEP_EVERY_MS, 'retention', async () => {
  console.log('retention sweep', await sweepExpiredData(db, storage));
});

let claims = 0;
const concurrency = workerConcurrency();
const pool = startPool({
  concurrency,
  claim: async () =>
    budget.stopped
      ? null
      : claimNextJob(db, { paidOnly: budget.paidOnly, fair: isFairTurn(++claims) }),
  run: (job) => runJob(db, job, steps, notify, mailBuyer),
  onError: reportError('job loop'),
  idleMs: IDLE_MS,
});
console.log(`worker polling for jobs, ${concurrency} at a time`);

/**
 * A take on fal outlives this process. Its request is on the job row, so once the heartbeat has
 * been silent for `STALE_AFTER_SECONDS` the next worker's reaper requeues the job and it resumes.
 */
process.off('SIGTERM', exitAtOnce);
process.on('SIGTERM', () => {
  void pool.stop(SHUTDOWN_GRACE_MS).then((left) => {
    if (left > 0) console.warn(`stopped with ${left} jobs left for the next worker`);
    process.exit(0);
  });
});
