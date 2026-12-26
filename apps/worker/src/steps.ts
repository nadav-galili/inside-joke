import { faces, members, orders, videoCast, videos, type Db } from '@insidejoke/db';
import type { GenerationStep, Script } from '@insidejoke/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ClaimedJob } from './claim.ts';
import { isOver } from './film-state.ts';
import { buildVideoPrompt } from './prompt.ts';
import type { Moderator, ScriptModerator } from './providers/moderator.ts';
import { UnusableScriptError, type ScriptWriter } from './providers/script-writer.ts';
import type { VideoGenerator } from './providers/video-generator.ts';
import { finishedTakes, keepTake, type Download } from './raw-takes.ts';
import { extractFrames, renderFilm } from './render.ts';
import { openSpendLog } from './spend.ts';
import { videoKey, type Storage } from './storage.ts';

/** What a step reports back: its output, what it cost, and any change to the video row. */
export type StepResult = {
  output: unknown;
  costUsd: number;
  provider?: string;
  model?: string;
  requestId?: string;
  videoUpdate?: { script?: Script; r2Key?: string };
};

export type StepHandler = (job: ClaimedJob) => Promise<StepResult>;

export type StepDeps = {
  writeScript: ScriptWriter;
  generateVideo: VideoGenerator;
  storage: Storage;
  moderate: Moderator;
  moderateScript: ScriptModerator;
  render?: typeof renderFilm;
  download?: Download;
  /** True once this worker has been told to stop. */
  stopping?: () => boolean;
};

/** A finished take is a few megabytes; a download that hangs must not hold the job for ever. */
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;
/** Frames of each take the moderation check looks at. */
const FRAMES_PER_TAKE = 4;

export async function downloadToFile(url: string, file: string): Promise<void> {
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`download failed: ${res.status} ${url}`);
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
}

async function loadVideo(db: Db, videoId: string) {
  const [video] = await db.select().from(videos).where(eq(videos.id, videoId));
  if (!video) throw new Error(`video ${videoId} not found`);
  return video;
}

/** The cast in a stable order with each one's active selfie, if they still have one. */
async function loadCast(db: Db, videoId: string) {
  return db
    .select({ memberId: members.id, displayName: members.displayName, faceKey: faces.r2Key })
    .from(videoCast)
    .innerJoin(members, eq(members.id, videoCast.memberId))
    .leftJoin(faces, and(eq(faces.memberId, members.id), isNull(faces.revokedAt)))
    .where(eq(videoCast.videoId, videoId))
    .orderBy(members.id);
}

/** What the writer needs to know about a film sold in the shop; nothing for the app's films. */
async function shopFilm(db: Db, video: typeof videos.$inferSelect, castIds: string[]) {
  if (video.kind === 'chat') return {};
  const [order] = video.orderId
    ? await db
        .select({ name: orders.name, locale: orders.locale })
        .from(orders)
        .where(eq(orders.id, video.orderId))
    : [];
  const [star] = video.starMemberId
    ? await db
        .select({ displayName: members.displayName })
        .from(members)
        .where(eq(members.id, video.starMemberId))
    : [];
  // A birthday order is named after its birthday person.
  const named = video.kind === 'birthday' ? order?.name : undefined;
  return {
    star: {
      displayName: star?.displayName ?? named ?? null,
      inCast: castIds.some((id) => id === video.starMemberId),
    },
    orderName: order?.name,
    locale: order?.locale,
  };
}

export function createSteps(db: Db, deps: StepDeps): Record<GenerationStep, StepHandler> {
  const render = deps.render ?? renderFilm;
  const download = deps.download ?? downloadToFile;

  return {
    async script(job) {
      const video = await loadVideo(db, job.videoId);
      if (!video.inputText) throw new Error('video has no chat text to write from');
      const cast = await loadCast(db, job.videoId);
      const log = await openSpendLog(db, job);
      const written = await deps
        .writeScript({
          inputText: video.inputText,
          style: video.style,
          cast: cast.map(({ memberId, displayName }) => ({ memberId, displayName })),
          kind: video.kind,
          scenes: video.scenes,
          ...(await shopFilm(
            db,
            video,
            cast.map((c) => c.memberId),
          )),
        })
        .catch(async (e: unknown) => {
          // Paid for, whether or not it can be used.
          if (e instanceof UnusableScriptError) await log.spent(e.costUsd);
          throw e;
        });
      await log.spent(written.costUsd);
      return {
        output: { title: written.script.title },
        costUsd: written.costUsd,
        provider: 'anthropic',
        model: written.model,
        requestId: written.requestId,
        videoUpdate: { script: written.script },
      };
    },

    async video(job) {
      const video = await loadVideo(db, job.videoId);
      if (!video.script) throw new Error('video has no script yet');
      // Nothing is filmed before the words are checked; the user may have rewritten them.
      const log = await openSpendLog(db, job);
      const check = await deps.moderateScript(video.script);
      await log.spent(check.costUsd);
      if (!check.safe) throw new ModerationBlockedError(check.reason);
      const cast = await loadCast(db, job.videoId);
      const faceKeys = new Map(cast.map((c) => [c.memberId, c.faceKey]));
      // Image N in the prompt is the Nth cast member of the script, so the URLs follow that order.
      const referenceImageUrls = await Promise.all(
        video.script.cast.map(async (c) => {
          const key = faceKeys.get(c.memberId);
          // Consent can be revoked after the script was written; never fall back to an old face.
          if (!key) throw new ConsentWithdrawnError(c.memberId);
          return deps.storage.readUrl(key);
        }),
      );
      if (!job.requestId) {
        // A take started now could be killed before its request is written down, and paid for twice.
        if (deps.stopping?.()) throw new WorkerStoppingError();
        // Another take may have failed, or the order been refunded, while the words were checked.
        if (await isOver(db, video.id)) throw new Error('the film ended before this take started');
      }
      const generated = await deps.generateVideo({
        prompt: buildVideoPrompt(video.script, video.style, {
          scene: job.scene,
          scenes: video.scenes,
        }),
        referenceImageUrls,
        // Set when a worker stopped mid-take: the take was paid for, so wait on it instead.
        resumeRequestId: job.requestId,
        // A crash between fal accepting the request and this write still loses it; the window is
        // one round trip.
        onSubmitted: log.takeAccepted,
      });
      return {
        output: await keepTake(job, generated.videoUrl, deps.storage, download),
        costUsd: generated.costUsd + check.costUsd,
        provider: 'fal',
        model: generated.model,
        requestId: generated.requestId,
      };
    },

    async finish(job) {
      const video = await loadVideo(db, job.videoId);
      if (!video.script) throw new Error('video has no script');
      const urls = await finishedTakes(db, deps.storage, video.id, video.scenes);

      const workDir = await mkdtemp(path.join(tmpdir(), 'finish-'));
      try {
        const takes = urls.map((_, scene) => path.join(workDir, `take-${scene}.mp4`));
        const output = path.join(workDir, 'final.mp4');
        await Promise.all(urls.map((url, scene) => download(url, takes[scene]!)));
        await render({
          takes,
          output,
          workDir,
          beats: video.script.beats,
          subtitleLanguage: video.script.subtitleLanguage,
          watermark: video.watermarked,
        });
        // Nothing is delivered before it's checked.
        const log = await openSpendLog(db, job);
        const verdict = await deps.moderate(
          await extractFrames(output, workDir, FRAMES_PER_TAKE * video.scenes),
        );
        await log.spent(verdict.costUsd);
        if (!verdict.safe) throw new ModerationBlockedError(verdict.reason);
        const key = videoKey(video.id);
        await deps.storage.uploadFile(key, output, 'video/mp4');
        return {
          output: { r2Key: key, moderation: verdict.reason },
          costUsd: verdict.costUsd,
          provider: 'anthropic',
          model: verdict.model,
          videoUpdate: { r2Key: key },
        };
      } finally {
        await rm(workDir, { recursive: true, force: true });
      }
    },
  };
}

/** The finished video failed the moderation check. It is never delivered, and a retry won't help. */
export class ModerationBlockedError extends Error {
  constructor(reason: string) {
    super(`blocked by moderation: ${reason}`);
  }
}

/** A cast member withdrew consent after the script was written. Retrying won't help. */
export class ConsentWithdrawnError extends Error {
  constructor(memberId: string) {
    super(`cast member ${memberId} has no active face; consent was withdrawn`);
  }
}

/** The worker was told to stop before this step spent anything; the job waits for the next worker. */
export class WorkerStoppingError extends Error {
  constructor() {
    super('the worker is stopping');
  }
}
