import * as Sentry from '@sentry/node';
import type { Db } from '@insidejoke/db';
import { HEARTBEAT_MS, touchJob, type ClaimedJob } from './claim.ts';
import { failStep, finishStep, skipIfOver } from './film-state.ts';
import type { FailureReason, OrderMailer } from './order-mail.ts';
import { ScriptRefusedError } from './providers/script-writer.ts';
import { VideoRequestFailedError } from './providers/video-generator.ts';
import {
  ConsentWithdrawnError,
  ModerationBlockedError,
  WorkerStoppingError,
  type StepHandler,
} from './steps.ts';

export const MAX_ATTEMPTS = 3;
/** Wait before a retry, doubling per attempt: 30s, 60s. */
const retryDelaySeconds = (attempts: number) => 30 * 2 ** (attempts - 1);

/** What a failure means for the buyer. All but `other` are permanent: a retry can't fix them. */
function failureReason(e: unknown): FailureReason {
  if (e instanceof ConsentWithdrawnError) return 'consent';
  if (e instanceof ScriptRefusedError || e instanceof ModerationBlockedError) return 'content';
  return 'other';
}

/** Tells the creator a paid video is ready or failed. Never throws. */
export type Notify = (videoId: string, outcome: 'ready' | 'failed') => Promise<void>;

export async function runJob(
  db: Db,
  job: ClaimedJob,
  handlers: Record<ClaimedJob['step'], StepHandler>,
  notify: Notify = async () => {},
  mailBuyer: OrderMailer = async () => {},
) {
  // The film, or the whole account, was deleted while queued, another take failed it, or its order
  // was refunded: spend nothing more on it.
  if (await skipIfOver(db, job)) return;
  const heartbeat = setInterval(() => {
    touchJob(db, job).catch((e: unknown) => console.error(`heartbeat for job ${job.id} failed`, e));
  }, HEARTBEAT_MS);
  try {
    // A job that keeps taking its worker down with it (each crash is an attempt) stops here. One
    // that holds a paid request gets one more go, to collect the take rather than refund it.
    const limit = MAX_ATTEMPTS + (job.requestId ? 1 : 0);
    if (job.attempts > limit) throw new Error(`gave up after ${job.attempts - 1} attempts`);
    const finished = await finishStep(db, job, await handlers[job.step](job));
    if (!finished || job.step !== 'finish') return;
    // A web order's buyer has no app: they get one email when all their films are there.
    if (finished.delivered) await mailBuyer(finished.delivered, { outcome: 'delivered' });
    else if (!finished.video.orderId) await notify(job.videoId, 'ready');
  } catch (e) {
    // Nothing was spent, and this worker is going away: the reaper gives the job to the next one.
    if (e instanceof WorkerStoppingError) return;
    const message = e instanceof Error ? e.message : String(e);
    console.error(`job ${job.id} (${job.step}) failed on attempt ${job.attempts}`, e);
    Sentry.captureException(e, { tags: { step: job.step }, extra: { jobId: job.id } });
    const reason = failureReason(e);
    const retry = job.attempts < MAX_ATTEMPTS && reason === 'other';
    const failed = await failStep(db, job, {
      message,
      retryAt: retry ? new Date(Date.now() + retryDelaySeconds(job.attempts) * 1000) : null,
      // Only a request the provider says failed is dropped; any other error (a timeout, the
      // network, the database) resumes the same paid request on the retry.
      dropRequest: e instanceof VideoRequestFailedError,
    });
    if (!failed) return;
    if (failed.order) {
      await mailBuyer(failed.order, { outcome: 'failed', kind: failed.video.kind, reason });
    } else if (!failed.video.orderId && job.step !== 'script') {
      await notify(job.videoId, 'failed');
    }
  } finally {
    clearInterval(heartbeat);
  }
}
