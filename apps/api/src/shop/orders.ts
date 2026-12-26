import {
  faces,
  generationJobs,
  groups,
  members,
  orders,
  reports,
  users,
  videoCast,
  videos,
  type Db,
} from '@insidejoke/db';
import {
  MAX_ORDER_SCRIPTS,
  MAX_SCRIPT_ATTEMPTS,
  SHOP_PRODUCTS,
  type FilmKind,
  type OrderView,
  type ShopFilmView,
  type VideoStatus,
} from '@insidejoke/shared';
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Storage } from '../storage.ts';

export type Order = typeof orders.$inferSelect;
export type Film = typeof videos.$inferSelect;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Reads work the same inside a transaction and out of one. */
type Reader = Pick<Db, 'select' | 'selectDistinctOn'>;

export type OrderDeps = {
  storage: Storage;
  /** Where the shop is reached from outside. No trailing slash. */
  publicUrl: string;
};

/** Filming is paid for and running: too late to refund, and the order can't be deleted yet. */
const FILMING: VideoStatus[] = ['paid', 'generating'];

/**
 * Takes the order's row for the rest of the transaction. Everything that changes an order starts
 * here, so two clicks, or a click and a webhook, run one after the other.
 */
export async function lockOrder(tx: Tx, orderId: string): Promise<Order> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
  if (!order) throw new Error('order row is gone');
  return order;
}

/**
 * Whether the buyer erased the order. Paying always makes a group and only deleting (or a refund)
 * removes it, so a paid order without one was deleted. Its row stays as the record of the sale.
 */
export const isDeleted = (order: Order) => order.status === 'paid' && order.groupId === null;

/** The newest film of each kind the buyer has asked for, in the product's order. */
export async function currentFilms(db: Reader, order: Order): Promise<Film[]> {
  const rows = await db
    .selectDistinctOn([videos.kind])
    .from(videos)
    .where(eq(videos.orderId, order.id))
    .orderBy(videos.kind, desc(videos.createdAt));
  const kinds = SHOP_PRODUCTS[order.product].films.map((f) => f.kind);
  return rows.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
}

/** Script jobs the order has run or queued, in all and per film. */
export async function scriptCounts(db: Reader, orderId: string) {
  const rows = await db
    .select({ videoId: generationJobs.videoId, n: count() })
    .from(generationJobs)
    .innerJoin(videos, eq(videos.id, generationJobs.videoId))
    .where(and(eq(videos.orderId, orderId), eq(generationJobs.step, 'script')))
    .groupBy(generationJobs.videoId);
  const byFilm = new Map(rows.map((r) => [r.videoId, r.n]));
  return { total: rows.reduce((sum, r) => sum + r.n, 0), of: (id: string) => byFilm.get(id) ?? 0 };
}

/** How often each kind of film in the order has been sent to filming. */
export async function filmingCounts(db: Reader, orderId: string): Promise<Map<FilmKind, number>> {
  const rows = await db
    .select({ kind: videos.kind, n: countDistinct(videos.id) })
    .from(videos)
    .innerJoin(generationJobs, eq(generationJobs.videoId, videos.id))
    .where(and(eq(videos.orderId, orderId), eq(generationJobs.step, 'video')))
    .groupBy(videos.kind);
  return new Map(rows.map((r) => [r.kind, r.n]));
}

/** Which of these people are in the group with a selfie they still agree to. */
export async function consentedMembers(
  db: Reader,
  groupId: string,
  memberIds: string[],
): Promise<Set<string>> {
  if (memberIds.length === 0) return new Set();
  const rows = await db
    .select({ id: members.id })
    .from(members)
    .innerJoin(faces, and(eq(faces.memberId, members.id), isNull(faces.revokedAt)))
    .where(
      and(
        eq(members.groupId, groupId),
        ne(members.inviteStatus, 'left'),
        inArray(members.id, memberIds),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

const extension = (key: string) => /\.[a-z0-9]+$/.exec(key)?.[0] ?? '.mp4';

/** Fresh links to a finished film: one to play, one that saves it under its title. */
export async function filmLinks(storage: Storage, film: Film) {
  if (film.status !== 'ready' || !film.r2Key) return { playUrl: null, downloadUrl: null };
  const name = `${film.script?.title ?? 'Inside Joke'}${extension(film.r2Key)}`;
  const [playUrl, downloadUrl] = await Promise.all([
    storage.readUrl(film.r2Key),
    storage.readUrl(film.r2Key, name),
  ]);
  return { playUrl, downloadUrl };
}

/** What the buyer quotes when they write to us; `description` at the provider has it too. */
export const orderNumber = (orderId: string) =>
  `IJ-${orderId.replaceAll('-', '').slice(0, 10).toUpperCase()}`;

/**
 * Whether the buyer can still take the money back by themselves: until filming starts, or when it
 * failed. Never again once any film was ready, or once someone in a film ended it while it was being
 * filmed: the filming was paid for, and that someone can be the buyer. Then it is up to the owner.
 */
export async function isRefundable(db: Reader, order: Order): Promise<boolean> {
  if (order.status !== 'paid' || order.groupId === null || order.deliveredAt) return false;
  const [blocking] = await db
    .select({ id: videos.id })
    .from(videos)
    .where(
      and(
        eq(videos.orderId, order.id),
        or(
          isNotNull(videos.readyAt),
          inArray(videos.status, [...FILMING, 'ready']),
          endedByItsCast(db),
        ),
      ),
    )
    .limit(1);
  return !blocking;
}

/** Someone took the film down, or took their face back, after its takes were sent to filming. */
function endedByItsCast(db: Reader) {
  const removed = db
    .select({ one: sql`1` })
    .from(reports)
    .innerJoin(
      generationJobs,
      and(eq(generationJobs.videoId, reports.videoId), eq(generationJobs.step, 'video')),
    )
    .where(and(eq(reports.videoId, videos.id), eq(reports.reason, 'cast_member_removal')));
  // A film missing a face it needs fails. A face removed after the film had already failed is
  // not the cause: the film's jobs were last touched before that.
  const faceRemoved = db
    .select({ one: sql`1` })
    .from(videoCast)
    .innerJoin(faces, eq(faces.memberId, videoCast.memberId))
    .innerJoin(
      generationJobs,
      and(eq(generationJobs.videoId, videoCast.videoId), ne(generationJobs.step, 'script')),
    )
    .where(
      and(
        eq(videoCast.videoId, videos.id),
        gte(faces.revokedAt, generationJobs.createdAt),
        lte(faces.revokedAt, generationJobs.updatedAt),
      ),
    );
  return or(exists(removed), exists(faceRemoved));
}

export const isFilming = (films: Film[]) => films.some((f) => FILMING.includes(f.status));

/** The order as its buyer sees it. Never the text they sent: that only goes to the writer. */
export async function orderView(
  db: Db,
  { storage, publicUrl }: OrderDeps,
  orderId: string,
): Promise<OrderView> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new Error('order row is gone');
  const base = {
    product: order.product,
    locale: order.locale,
    status: order.status,
    name: order.name,
    test: order.provider === 'test',
  };
  const [group] = order.groupId
    ? await db.select().from(groups).where(eq(groups.id, order.groupId))
    : [];
  if (order.status !== 'paid' || !group) {
    return { ...base, inviteUrl: null, watchUrl: null, members: [], films: [], canRefund: false };
  }

  const [people, films, scripts, canRefund] = await Promise.all([
    db
      .select({ id: members.id, displayName: members.displayName, faceId: faces.id })
      .from(members)
      .leftJoin(faces, and(eq(faces.memberId, members.id), isNull(faces.revokedAt)))
      .where(and(eq(members.groupId, group.id), ne(members.inviteStatus, 'left')))
      .orderBy(members.createdAt),
    currentFilms(db, order),
    scriptCounts(db, order.id),
    isRefundable(db, order),
  ]);
  const cast = await castOf(
    db,
    films.map((f) => f.id),
  );
  return {
    ...base,
    inviteUrl: `${publicUrl}/join/${group.inviteCode}`,
    watchUrl: films.some((f) => f.status === 'ready') ? `${publicUrl}/w/${order.watchToken}` : null,
    members: people.map(({ id, displayName, faceId }) => ({
      id,
      displayName,
      hasFace: faceId !== null,
    })),
    films: await Promise.all(
      films.map(async (film): Promise<ShopFilmView> => {
        const gone = film.status === 'deleted';
        return {
          id: film.id,
          kind: film.kind,
          style: film.style,
          scenes: film.scenes,
          status: film.status,
          // Someone took it down: its words go with it.
          title: gone ? null : (film.script?.title ?? null),
          script: gone ? null : film.script,
          cast: cast
            .filter((c) => c.videoId === film.id)
            .map(({ memberId, displayName }) => ({
              memberId,
              displayName,
              isStar: memberId === film.starMemberId,
            })),
          ...(await filmLinks(storage, film)),
          canRewrite:
            film.status === 'script_ready' &&
            film.inputText !== null &&
            scripts.of(film.id) < MAX_SCRIPT_ATTEMPTS &&
            scripts.total < MAX_ORDER_SCRIPTS,
        };
      }),
    ),
    canRefund,
  };
}

export async function castOf(db: Reader, videoIds: string[]) {
  if (videoIds.length === 0) return [];
  return db
    .select({
      videoId: videoCast.videoId,
      memberId: members.id,
      displayName: members.displayName,
    })
    .from(videoCast)
    .innerJoin(members, eq(members.id, videoCast.memberId))
    .where(inArray(videoCast.videoId, videoIds))
    .orderBy(members.createdAt, members.id);
}

/**
 * Deletes everything an order made: its films, the group with everyone's selfies, and the invite
 * link, so nobody can add a face to an order that is over. Returns the files to remove once the
 * transaction has committed. The order's own row stays.
 */
export async function takeAwayContent(tx: Tx, order: Order): Promise<string[]> {
  if (!order.userId) return [];
  const mine = tx.select({ id: groups.id }).from(groups).where(eq(groups.ownerId, order.userId));
  const faceKeys = await tx
    .select({ key: faces.r2Key })
    .from(faces)
    .innerJoin(members, eq(members.id, faces.memberId))
    .where(inArray(members.groupId, mine));
  const filmKeys = await tx
    .select({ key: videos.r2Key })
    .from(videos)
    .where(eq(videos.creatorId, order.userId));
  // The group, members, faces, films and jobs go with the user row.
  await tx.delete(users).where(eq(users.id, order.userId));
  return [...faceKeys, ...filmKeys].flatMap((r) => (r.key ? [r.key] : []));
}

/** The rows are gone, so a failed removal is only logged; the worker's sweep finds the file. */
export async function removeFiles(storage: Storage, keys: string[]) {
  const removed = await Promise.allSettled(
    [...new Set(keys)].map(async (key) => storage.remove(key)),
  );
  for (const r of removed) if (r.status === 'rejected') console.error('orphaned object', r.reason);
}
