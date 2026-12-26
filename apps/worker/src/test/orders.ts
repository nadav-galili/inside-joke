import { generationJobs, orders, videoCast, videos, type Db } from '@insidejoke/db';
import { SHOP_PRODUCTS, VIDEO_SECONDS, type Script, type ShopProductId } from '@insidejoke/shared';
import { sampleScript, seedVideo } from './fixtures.ts';

/** A script whose film is `scenes` takes: the sample's three beats in every take. */
export function sampleFilm(cast: { id: string }[], scenes: number): Script {
  const script = sampleScript(cast);
  const beats = Array.from({ length: scenes }, (_, scene) =>
    script.beats.map((b) => ({
      ...b,
      fromSecond: b.fromSecond + scene * VIDEO_SECONDS,
      toSecond: b.toSecond + scene * VIDEO_SECONDS,
      action: `${b.action} (take ${scene + 1})`,
    })),
  ).flat();
  return { ...script, beats };
}

/**
 * A paid web order with its films approved and waiting to be shot, as "Film it" leaves them, but
 * without their jobs.
 */
export async function seedOrder(
  db: Db,
  opts: { product?: ShopProductId; provider?: 'paypal' | 'test'; locale?: 'en' | 'he' } = {},
) {
  const { product = 'birthday_film', provider = 'paypal', locale = 'en' } = opts;
  const { video: app, cast } = await seedVideo(db);
  const [order] = await db
    .insert(orders)
    .values({
      token: crypto.randomUUID(),
      watchToken: crypto.randomUUID(),
      product,
      locale,
      name: 'Dani B',
      email: 'buyer@example.com',
      amountCents: SHOP_PRODUCTS[product].priceCents,
      currency: 'USD',
      status: 'paid',
      provider,
      userId: app.creatorId,
      groupId: app.groupId,
      paidAt: new Date(),
    })
    .returning();
  const films = await db
    .insert(videos)
    .values(
      SHOP_PRODUCTS[product].films.map((film) => ({
        groupId: app.groupId,
        creatorId: app.creatorId,
        orderId: order!.id,
        kind: film.kind,
        scenes: film.scenes,
        style: film.defaultStyle,
        starMemberId: cast[0]!.id,
        script: sampleFilm(cast, film.scenes),
        status: 'paid' as const,
        watermarked: false,
      })),
    )
    .returning();
  await db
    .insert(videoCast)
    .values(films.flatMap((f) => cast.map((m) => ({ videoId: f.id, memberId: m.id }))));
  return { order: order!, films, film: films[0]!, cast };
}

/** Queues every take of a film, as the API does when the buyer presses "Film it". */
export async function queueTakes(db: Db, film: { id: string; scenes: number }) {
  await db.insert(generationJobs).values(
    Array.from({ length: film.scenes }, (_, scene) => ({
      videoId: film.id,
      step: 'video' as const,
      scene,
    })),
  );
}
