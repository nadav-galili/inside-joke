import { generationJobs, orders, users, videos, type Db } from '@insidejoke/db';
import { SHOP_PRODUCTS } from '@insidejoke/shared';
import { and, eq, ne, notInArray, sql } from 'drizzle-orm';
import { ownedByRun, type ClaimedJob } from './claim.ts';
import type { StepResult } from './steps.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Video = typeof videos.$inferSelect;
type Order = typeof orders.$inferSelect;

/** Nothing moves a film on from these: it was taken down, or it already failed once. */
const OVER: Video['status'][] = ['failed', 'deleted'];
const notOver = (videoId: string) => and(eq(videos.id, videoId), notInArray(videos.status, OVER));

/** Why nothing more may be spent on a film, or null while it is still being made. */
function whyStopped(video: Video | undefined, order: Order | undefined): string | null {
  if (!video || video.status === 'deleted') return 'video deleted';
  if (video.status === 'failed') return 'video failed';
  if (order?.status === 'refunded') return 'order refunded';
  return null;
}

/**
 * Locks a film's order and then the film. Workers finishing two takes of one film, or two films of
 * one order, go one at a time from here, so the later one sees what the earlier one did: without
 * this each could miss the other, and the film would never be joined or the order never delivered.
 * The order comes first everywhere, or two transactions could wait on each other for ever.
 */
async function lockFilm(tx: Tx, videoId: string) {
  const [link] = await tx
    .select({ orderId: videos.orderId })
    .from(videos)
    .where(eq(videos.id, videoId));
  const [order] = link?.orderId
    ? await tx.select().from(orders).where(eq(orders.id, link.orderId)).for('no key update')
    : [];
  const [video] = await tx.select().from(videos).where(eq(videos.id, videoId)).for('no key update');
  return { video, order };
}

/** Fails the film of a refunded order, so no page or job goes on waiting for it. */
async function dropRefunded(tx: Tx, videoId: string) {
  await tx
    .update(videos)
    .set({ status: 'failed', inputText: null })
    .where(and(notOver(videoId), ne(videos.status, 'ready')));
}

/** Whether a film ended since its job was claimed, to ask again just before paying for a take. */
export async function isOver(db: Db, videoId: string): Promise<boolean> {
  const [row] = await db
    .select({ video: videos, order: orders })
    .from(videos)
    .leftJoin(orders, eq(orders.id, videos.orderId))
    .where(eq(videos.id, videoId));
  return whyStopped(row?.video, row?.order ?? undefined) !== null;
}

/** Ends a job whose film is over, spending nothing. False when there is still work to do. */
export async function skipIfOver(db: Db, job: ClaimedJob): Promise<boolean> {
  return db.transaction(async (tx) => {
    const { video, order } = await lockFilm(tx, job.videoId);
    const reason = whyStopped(video, order);
    if (!reason) return false;
    await tx
      .update(generationJobs)
      .set({ status: 'failed', error: reason, updatedAt: new Date() })
      .where(ownedByRun(job));
    if (order?.status === 'refunded') await dropRefunded(tx, job.videoId);
    return true;
  });
}

/** What came of a step that succeeded, for whoever has to be told. */
export type Finished = {
  video: Video;
  /** Set when this film was the last one its order was waiting for. */
  delivered: Order | null;
};

/**
 * Records a finished step and moves its film on. Null when the job was taken over by another
 * worker or the film ended meanwhile: the cost is still recorded, but the film stays as it was.
 */
export async function finishStep(
  db: Db,
  job: ClaimedJob,
  result: StepResult,
): Promise<Finished | null> {
  return db.transaction(async (tx) => {
    const { video, order } = await lockFilm(tx, job.videoId);
    const owned = await tx
      .update(generationJobs)
      .set({
        status: 'done',
        output: result.output,
        costUsd: String(result.costUsd),
        provider: result.provider ?? null,
        model: result.model ?? null,
        requestId: result.requestId ?? null,
        updatedAt: new Date(),
      })
      .where(ownedByRun(job))
      .returning({ id: generationJobs.id });
    if (owned.length === 0 || !video) return null;
    await tx
      .update(videos)
      .set({ costUsd: sql`${videos.costUsd} + ${result.costUsd}` })
      .where(eq(videos.id, video.id));
    if (whyStopped(video, order)) {
      if (order?.status === 'refunded') await dropRefunded(tx, video.id);
      return null;
    }
    await tx
      .update(videos)
      .set({
        ...result.videoUpdate,
        ...(job.step === 'script' ? { status: 'script_ready' as const } : {}),
        ...(job.step === 'video' ? { status: 'generating' as const } : {}),
        ...(job.step === 'finish' ? { status: 'ready' as const, readyAt: new Date() } : {}),
      })
      .where(notOver(video.id));
    // After `script` the user approves and pays; the API queues the takes.
    if (job.step === 'video') await queueFinish(tx, video);
    const delivered = job.step === 'finish' && order ? await deliver(tx, order) : null;
    return { video, delivered };
  });
}

/** Queues the one `finish` job once every take is in. The film is locked, so it's never two. */
async function queueFinish(tx: Tx, video: Video) {
  const jobs = await tx
    .select({
      step: generationJobs.step,
      scene: generationJobs.scene,
      status: generationJobs.status,
    })
    .from(generationJobs)
    .where(and(eq(generationJobs.videoId, video.id), ne(generationJobs.status, 'failed')));
  if (jobs.some((j) => j.step === 'finish')) return;
  const filmed = new Set(
    jobs.filter((j) => j.step === 'video' && j.status === 'done').map((j) => j.scene),
  );
  for (let scene = 0; scene < video.scenes; scene++) if (!filmed.has(scene)) return;
  await tx.insert(generationJobs).values({ videoId: video.id, step: 'finish' });
}

/**
 * The order once every film of its product is ready, or null while one is missing. `deliveredAt`
 * is set the first time only; a film made again later still counts as news for the buyer.
 */
async function deliver(tx: Tx, order: Order): Promise<Order | null> {
  const ready = await tx
    .select({ kind: videos.kind })
    .from(videos)
    .where(and(eq(videos.orderId, order.id), eq(videos.status, 'ready')));
  const kinds = new Set(ready.map((v) => v.kind));
  if (!SHOP_PRODUCTS[order.product].films.every((film) => kinds.has(film.kind))) return null;
  if (!order.deliveredAt) {
    await tx.update(orders).set({ deliveredAt: new Date() }).where(eq(orders.id, order.id));
  }
  return order;
}

/** A film that just failed for good, once, whichever of its jobs got there first. */
export type Failed = { video: Video; order: Order | null };

/**
 * Records a failed attempt. With `retryAt` the job goes back in the queue; without it the film
 * fails, its other queued jobs are dropped, and an app user gets their free video or credit back.
 * A web buyer has no credits: they can film it again or be refunded from their order page.
 */
export async function failStep(
  db: Db,
  job: ClaimedJob,
  failure: { message: string; retryAt: Date | null; dropRequest: boolean },
): Promise<Failed | null> {
  return db.transaction(async (tx) => {
    const { video, order } = await lockFilm(tx, job.videoId);
    const owned = await tx
      .update(generationJobs)
      .set({
        status: failure.retryAt ? 'queued' : 'failed',
        error: failure.message,
        ...(failure.dropRequest ? { requestId: null } : {}),
        runAfter: failure.retryAt ?? job.runAfter,
        updatedAt: new Date(),
      })
      .where(ownedByRun(job))
      .returning({ id: generationJobs.id });
    if (owned.length === 0 || failure.retryAt || !video) return null;
    if (whyStopped(video, order)) {
      if (order?.status === 'refunded') await dropRefunded(tx, video.id);
      return null;
    }
    await tx.update(videos).set({ status: 'failed' }).where(notOver(video.id));
    await tx
      .update(generationJobs)
      .set({ status: 'failed', error: 'another part of the film failed', updatedAt: new Date() })
      .where(and(eq(generationJobs.videoId, video.id), eq(generationJobs.status, 'queued')));
    // The script comes before payment, so only a later step has anything to give back.
    if (!video.orderId && job.step !== 'script') {
      await tx
        .update(users)
        .set(
          video.watermarked
            ? { freeVideoUsed: false }
            : { videoCredits: sql`${users.videoCredits} + 1` },
        )
        .where(eq(users.id, video.creatorId));
    }
    return { video, order: order ?? null };
  });
}
