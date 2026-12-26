import { generationJobs, videoCast, videos, type Db } from '@insidejoke/db';
import {
  MAX_FILMINGS_PER_KIND,
  MAX_ORDER_SCRIPTS,
  MAX_SCRIPT_ATTEMPTS,
  SHOP_PRODUCTS,
  updateScriptSchema,
  writeScriptsSchema,
  type FilmKind,
  type VideoStatus,
} from '@insidejoke/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { applyWordEdits } from '../script-edit.ts';
import { readBody, type OrderVariables } from './access.ts';
import {
  castOf,
  consentedMembers,
  currentFilms,
  filmingCounts,
  lockOrder,
  orderView,
  scriptCounts,
  type Film,
  type Order,
  type OrderDeps,
  type Tx,
} from './orders.ts';

const ERRORS = {
  wrong_film: 400,
  star_required: 400,
  star_not_in_cast: 400,
  shape_changed: 400,
  not_found: 404,
  not_paid: 409,
  cast_without_consent: 409,
  already_filming: 409,
  not_editable: 409,
  not_rewritable: 409,
  nothing_to_film: 409,
  too_many_scripts: 429,
  too_many_filmings: 429,
  too_many_attempts: 429,
} as const;
type ErrorCode = keyof typeof ERRORS;

/** Thrown inside a transaction to undo it and answer with a code from the contract. */
class Refused extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

/** A film in one of these can be started over; the rest are being made or already there. */
const CAN_START_OVER: VideoStatus[] = ['script_ready', 'failed', 'deleted'];

/** An order that is paid, not refunded and not deleted, with the ids its films hang on. */
function paidOrder(order: Order): { userId: string; groupId: string } {
  const { status, userId, groupId } = order;
  if (status !== 'paid' || !userId || !groupId) throw new Refused('not_paid');
  return { userId, groupId };
}

/**
 * Scripts and filming for one order. Every change locks the order first, so a double click finds
 * the work of the first click done and is refused, instead of filming twice.
 */
export function filmRoutes(db: Db, deps: OrderDeps) {
  const app = new Hono<{ Variables: OrderVariables }>();

  /** Runs `change` on the locked order; its refusals roll everything back. */
  async function changeOrder(
    order: Order,
    change: (tx: Tx, order: Order) => Promise<void>,
  ): Promise<{ error: ErrorCode } | null> {
    try {
      await db.transaction(async (tx) => change(tx, await lockOrder(tx, order.id)));
      return null;
    } catch (e) {
      if (e instanceof Refused) return { error: e.code };
      throw e;
    }
  }

  async function filmOf(tx: Tx, order: Order, id: string): Promise<Film> {
    // Compared here, not in SQL: an id that isn't a uuid is a 404, not a database error.
    const mine = await tx.select().from(videos).where(eq(videos.orderId, order.id));
    const film = mine.find((f) => f.id === id);
    if (!film) throw new Refused('not_found');
    return film;
  }

  /** Starts the films named, or starts them over with new words, genre or cast. */
  app.post('/scripts', async (c) => {
    const order = c.get('order');
    const body = await readBody(c, writeScriptsSchema);
    if (!body) return c.json({ error: 'invalid_body' }, 400);
    const result = await changeOrder(order, async (tx, locked) => {
      const { films: asked } = body;
      const forSale = new Map(SHOP_PRODUCTS[locked.product].films.map((f) => [f.kind, f]));
      const kinds: FilmKind[] = asked.map((f) => f.kind);
      if (kinds.some((k) => !forSale.has(k)) || new Set(kinds).size < kinds.length) {
        throw new Refused('wrong_film');
      }
      for (const { kind, starMemberId, castMemberIds } of asked) {
        if (kind === 'birthday' && !starMemberId) throw new Refused('star_required');
        if (starMemberId && !castMemberIds.includes(starMemberId)) {
          throw new Refused('star_not_in_cast');
        }
      }

      const { userId, groupId } = paidOrder(locked);
      const castIds = [...new Set(asked.flatMap((f) => f.castMemberIds))];
      const consented = await consentedMembers(tx, groupId, castIds);
      if (castIds.some((id) => !consented.has(id))) throw new Refused('cast_without_consent');
      const old = (await currentFilms(tx, locked)).filter((f) => kinds.includes(f.kind));
      if (old.some((f) => !CAN_START_OVER.includes(f.status))) throw new Refused('already_filming');
      if ((await scriptCounts(tx, locked.id)).total + asked.length > MAX_ORDER_SCRIPTS) {
        throw new Refused('too_many_scripts');
      }
      const filmings = await filmingCounts(tx, locked.id);
      // Said now rather than after a script nobody could film.
      if (kinds.some((k) => (filmings.get(k) ?? 0) >= MAX_FILMINGS_PER_KIND)) {
        throw new Refused('too_many_filmings');
      }

      if (old.length > 0) {
        await tx
          .update(videos)
          .set({ status: 'deleted', inputText: null, r2Key: null })
          .where(
            inArray(
              videos.id,
              old.map((f) => f.id),
            ),
          );
      }
      for (const { kind, style, text, castMemberIds, starMemberId } of asked) {
        const [film] = await tx
          .insert(videos)
          .values({
            groupId,
            creatorId: userId,
            orderId: locked.id,
            kind,
            scenes: forSale.get(kind)!.scenes,
            starMemberId,
            inputText: text,
            style,
            watermarked: false,
          })
          .returning();
        await tx
          .insert(videoCast)
          .values(castMemberIds.map((memberId) => ({ videoId: film!.id, memberId })));
        await tx.insert(generationJobs).values({ videoId: film!.id, step: 'script' });
      }
    });
    if (result) return c.json(result, ERRORS[result.error]);
    return c.json(await orderView(db, deps, order.id), 201);
  });

  /** Saves the buyer's own words over the writer's. */
  app.put('/films/:id/script', async (c) => {
    const order = c.get('order');
    const body = await readBody(c, updateScriptSchema);
    if (!body) return c.json({ error: 'invalid_body' }, 400);
    const result = await changeOrder(order, async (tx, locked) => {
      paidOrder(locked);
      const film = await filmOf(tx, locked, c.req.param('id'));
      if (film.status !== 'script_ready' || !film.script) throw new Refused('not_editable');
      const script = applyWordEdits(film.script, body.script);
      if (!script) throw new Refused('shape_changed');
      await tx.update(videos).set({ script }).where(eq(videos.id, film.id));
    });
    if (result) return c.json(result, ERRORS[result.error]);
    return c.json(await orderView(db, deps, order.id));
  });

  /** Throws a script away and has a new one written from the same text. */
  app.post('/films/:id/rewrite', async (c) => {
    const order = c.get('order');
    const result = await changeOrder(order, async (tx, locked) => {
      paidOrder(locked);
      const film = await filmOf(tx, locked, c.req.param('id'));
      // The text is gone a week after it was sent; then there is nothing to write from.
      if (film.status !== 'script_ready' || !film.inputText) throw new Refused('not_rewritable');
      const scripts = await scriptCounts(tx, locked.id);
      if (scripts.of(film.id) >= MAX_SCRIPT_ATTEMPTS) throw new Refused('too_many_attempts');
      if (scripts.total >= MAX_ORDER_SCRIPTS) throw new Refused('too_many_scripts');
      await tx.update(videos).set({ status: 'draft', script: null }).where(eq(videos.id, film.id));
      await tx.insert(generationJobs).values({ videoId: film.id, step: 'script' });
    });
    if (result) return c.json(result, ERRORS[result.error]);
    return c.json(await orderView(db, deps, order.id));
  });

  /** "Film it": approves every script that is ready, deletes the text and starts the takes. */
  app.post('/film', async (c) => {
    const order = c.get('order');
    const result = await changeOrder(order, async (tx, locked) => {
      const { groupId } = paidOrder(locked);
      const films = (await currentFilms(tx, locked)).filter((f) => f.status === 'script_ready');
      if (films.length === 0) throw new Refused('nothing_to_film');
      // Someone may have taken their face back since the script was written.
      const castIds = (
        await castOf(
          tx,
          films.map((f) => f.id),
        )
      ).map((m) => m.memberId);
      const consented = await consentedMembers(tx, groupId, castIds);
      if (castIds.some((id) => !consented.has(id))) throw new Refused('cast_without_consent');
      const filmings = await filmingCounts(tx, locked.id);
      if (films.some((f) => (filmings.get(f.kind) ?? 0) >= MAX_FILMINGS_PER_KIND)) {
        throw new Refused('too_many_filmings');
      }
      for (const film of films) {
        // Only if it is still waiting: a friend can take a film down without locking the order.
        const [approved] = await tx
          .update(videos)
          .set({ status: 'paid', inputText: null, watermarked: false })
          .where(and(eq(videos.id, film.id), eq(videos.status, 'script_ready')))
          .returning({ id: videos.id });
        if (!approved) throw new Refused('nothing_to_film');
        await tx.insert(generationJobs).values(
          Array.from({ length: film.scenes }, (_, scene) => ({
            videoId: film.id,
            step: 'video' as const,
            scene,
          })),
        );
      }
    });
    if (result) return c.json(result, ERRORS[result.error]);
    return c.json(await orderView(db, deps, order.id));
  });

  return app;
}
