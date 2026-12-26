import { generationJobs, orders, videos, type Db } from '@insidejoke/db';
import { SHOP_PRODUCTS, VIDEO_SECONDS, type Script } from '@insidejoke/shared';
import { and, eq, isNotNull, lt, ne, sql } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import { castOf, currentFilms, type Film } from './orders.ts';

const SAMPLE = fileURLToPath(
  new URL('../../../mobile/assets/samples/the-bill.mp4', import.meta.url),
);
/** Long enough to see the page wait, short enough not to. */
const STEP_SECONDS = 3;

/** Obviously not written by anyone: a line per third of each take, for whoever is in the cast. */
function placeholderScript(film: Film, cast: { memberId: string; displayName: string }[]): Script {
  const hebrew = /[\u0590-\u05ff]/.test(film.inputText ?? '');
  const third = VIDEO_SECONDS / 3;
  return {
    title: hebrew ? `סרט לדוגמה: ${film.kind}` : `Sample film: ${film.kind}`,
    premise: hebrew ? 'תסריט לדוגמה, בלי בינה מלאכותית' : 'A sample script, written without any AI',
    setting: 'A plain stage with one light.',
    cast: cast.map(({ memberId, displayName }) => ({
      memberId,
      role: displayName.toUpperCase(),
      direction: 'Looks straight ahead, very serious.',
    })),
    beats: Array.from({ length: film.scenes * 3 }, (_, i) => {
      const speaker = cast[i % cast.length]!.displayName;
      return {
        fromSecond: i * third,
        toSecond: (i + 1) * third,
        action: `${speaker.toUpperCase()} steps into the light.`,
        speakerRole: speaker.toUpperCase(),
        line: `This is sample line ${i + 1}.`,
        subtitle: hebrew ? `זו שורה לדוגמה מספר ${i + 1}.` : `This is sample line ${i + 1}.`,
      };
    }),
    subtitleLanguage: hebrew ? 'he' : 'en',
  };
}

/**
 * Stands in for the worker in development: writes a placeholder script for each script job, and
 * "films" by handing over a sample video. Web orders only. Don't run a real worker beside it.
 */
export function startFakeWorker(db: Db, copyIn: (key: string, from: string) => Promise<void>) {
  async function finishFilm(film: Film) {
    const r2Key = `videos/${film.id}.mp4`;
    await copyIn(r2Key, SAMPLE);
    await db
      .update(videos)
      .set({ status: 'ready', r2Key, readyAt: new Date() })
      .where(and(eq(videos.id, film.id), eq(videos.status, 'generating')));
    const [order] = await db.select().from(orders).where(eq(orders.id, film.orderId!));
    const films = await currentFilms(db, order!);
    const all = SHOP_PRODUCTS[order!.product].films.length;
    if (!order!.deliveredAt && films.filter((f) => f.status === 'ready').length === all) {
      await db.update(orders).set({ deliveredAt: new Date() }).where(eq(orders.id, order!.id));
    }
  }

  async function tick() {
    const waiting = await db
      .select({ job: generationJobs, film: videos })
      .from(generationJobs)
      .innerJoin(videos, eq(videos.id, generationJobs.videoId))
      .where(
        and(
          eq(generationJobs.status, 'queued'),
          isNotNull(videos.orderId),
          ne(videos.status, 'deleted'),
          lt(generationJobs.createdAt, sql`now() - make_interval(secs => ${STEP_SECONDS})`),
        ),
      );
    for (const { job, film } of waiting) {
      if (job.step === 'script') {
        const script = placeholderScript(film, await castOf(db, [film.id]));
        await db
          .update(videos)
          .set({ status: 'script_ready', script })
          .where(and(eq(videos.id, film.id), eq(videos.status, 'draft')));
      } else {
        await db
          .update(videos)
          .set({ status: 'generating' })
          .where(and(eq(videos.id, film.id), eq(videos.status, 'paid')));
      }
      await db.update(generationJobs).set({ status: 'done' }).where(eq(generationJobs.id, job.id));
      const lastTake = job.step === 'video' && job.scene === film.scenes - 1;
      if (lastTake) {
        setTimeout(() => {
          finishFilm(film).catch((e: unknown) => console.error('fake worker', e));
        }, STEP_SECONDS * 1000);
      }
    }
  }

  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    tick()
      .catch((e: unknown) => console.error('fake worker', e))
      .finally(() => (busy = false));
  }, 1000);
}
