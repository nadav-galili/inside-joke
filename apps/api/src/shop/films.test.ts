import { faces, generationJobs, videoCast, videos, type Db } from '@insidejoke/db';
import {
  MAX_FILMINGS_PER_KIND,
  MAX_ORDER_SCRIPTS,
  MAX_SCRIPT_ATTEMPTS,
  type OrderView,
} from '@insidejoke/shared';
import { and, asc, eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  openTestDb,
  PUBLIC_URL,
  scriptFor,
  testDbUrl,
  testShop,
  type TestShop,
} from './test/kit.ts';

describe.skipIf(!testDbUrl)('making an order’s films', () => {
  let db: Db;
  let shop: TestShop;
  beforeAll(async () => {
    db = await openTestDb('shop_films');
  });
  beforeEach(() => {
    shop = testShop(db);
  });

  const jobsOf = (videoId: string, step: 'script' | 'video') =>
    db
      .select()
      .from(generationJobs)
      .where(and(eq(generationJobs.videoId, videoId), eq(generationJobs.step, step)))
      .orderBy(asc(generationJobs.scene));
  const viewOf = async (api: string) => (await shop.call('GET', api)).body as OrderView;
  const answer = ({ status, body }: { status: number; body: unknown }) => [status, body];

  async function withCast(overrides: Record<string, unknown> = {}) {
    const paid = await shop.paidOrder(overrides);
    const dani = await shop.join(paid.api, 'Dani');
    const ziv = await shop.join(paid.api, 'Ziv');
    return { ...paid, dani, ziv };
  }
  /** An order whose champion film has a script waiting for the buyer. */
  async function scripted() {
    const order = await withCast();
    await shop.writeScripts(order.api, [shop.film('champion', [order.dani.id])]);
    await shop.scriptsWritten(order.order.id);
    const [film] = (await viewOf(order.api)).films;
    return { ...order, film: film! };
  }

  it('starts films with one script job each and never sends the text back', async () => {
    const { api, dani, ziv, token, order } = await withCast();
    const res = await shop.writeScripts(api, [
      shop.film('loser', [dani.id, ziv.id], { starMemberId: null }),
      shop.film('champion', [ziv.id, dani.id]),
    ]);
    expect(res.status).toBe(201);
    const view = res.body as OrderView;
    // In the product's order, not the request's.
    expect(view.films.map((f) => [f.kind, f.status, f.scenes])).toEqual([
      ['champion', 'draft', 1],
      ['loser', 'draft', 1],
    ]);
    expect(view.films[0]!.cast).toEqual([
      { memberId: dani.id, displayName: 'Dani', isStar: false },
      { memberId: ziv.id, displayName: 'Ziv', isStar: true },
    ]);
    expect(view.films[1]!.cast.some((c) => c.isStar)).toBe(false);
    for (const film of view.films) expect(await jobsOf(film.id, 'script')).toHaveLength(1);
    const [row] = await db.select().from(videos).where(eq(videos.id, view.films[0]!.id));
    expect(row).toMatchObject({ orderId: order.id, watermarked: false, starMemberId: ziv.id });
    for (const text of [res.text, (await shop.call('GET', `/o/${token}`)).text]) {
      expect(text).not.toContain('SECRET-CHAT-TEXT');
    }
  });

  it('refuses films the order cannot have', async () => {
    const { api, dani, ziv } = await withCast();
    const birthday = await withCast({ product: 'birthday_film' });
    const stranger = birthday.dani.id;
    const champion = shop.film('champion', [dani.id]);
    const cases: [string, unknown[], number, string][] = [
      [api, [], 400, 'invalid_body'],
      [api, [{ ...champion, text: 'nul \0' }], 400, 'invalid_body'],
      [api, [{ ...champion, kind: 'chat' }], 400, 'invalid_body'],
      [api, [shop.film('birthday', [dani.id])], 400, 'wrong_film'],
      [api, [champion, champion], 400, 'wrong_film'],
      [api, [{ ...champion, starMemberId: ziv.id }], 400, 'star_not_in_cast'],
      [
        birthday.api,
        [shop.film('birthday', [stranger], { starMemberId: null })],
        400,
        'star_required',
      ],
      // Someone who consented for another order is nobody here.
      [api, [shop.film('champion', [stranger])], 409, 'cast_without_consent'],
      [api, [shop.film('champion', [crypto.randomUUID()])], 409, 'cast_without_consent'],
    ];
    for (const [path, films, status, error] of cases) {
      expect(answer(await shop.writeScripts(path, films))).toEqual([status, { error }]);
    }
    const old = { films: [champion], aiConsentVersion: 'ai-v0' };
    expect((await shop.call('POST', `${api}/scripts`, old)).status).toBe(400);
    expect((await viewOf(api)).films).toEqual([]);
  });

  it('casts nobody who took their face back', async () => {
    const { api, dani, film } = await scripted();
    await shop.call('POST', `${dani.manage}/remove`);
    const noConsent = [409, { error: 'cast_without_consent' }];
    expect(answer(await shop.call('POST', `${api}/film`))).toEqual(noConsent);
    expect(answer(await shop.writeScripts(api, [shop.film('loser', [dani.id])]))).toEqual(
      noConsent,
    );
    expect((await viewOf(api)).films[0]).toMatchObject({ id: film.id, status: 'script_ready' });
  });

  it('starts a film over only between makings', async () => {
    const { api, dani, film } = await scripted();
    const again = () => shop.writeScripts(api, [shop.film('champion', [dani.id])]);
    for (const status of ['draft', 'paid', 'generating', 'ready'] as const) {
      await shop.setFilm(film.id, { status });
      expect(answer(await again())).toEqual([409, { error: 'already_filming' }]);
    }
    let current = film.id;
    for (const status of ['script_ready', 'failed', 'deleted'] as const) {
      await shop.setFilm(current, { status });
      const res = await again();
      expect(res.status).toBe(201);
      const [old] = await db.select().from(videos).where(eq(videos.id, current));
      expect(old).toMatchObject({ status: 'deleted', inputText: null });
      const { films } = res.body as OrderView;
      expect(films).toHaveLength(1);
      expect(films[0]!.id).not.toBe(current);
      current = films[0]!.id;
    }
  });

  it('lets the buyer change words and nothing else', async () => {
    const { api, film, dani } = await scripted();
    const path = `${api}/films/${film.id}/script`;
    const script = scriptFor([dani.id]);
    const edited = {
      ...script,
      setting: 'INJECTED',
      beats: script.beats.map((b) => ({ ...b, action: 'INJECTED', line: 'New', subtitle: 'חדש' })),
    };
    const res = await shop.call('PUT', path, { script: edited });
    expect(res.status).toBe(200);
    const saved = (res.body as OrderView).films[0]!.script!;
    expect(saved.beats.map((b) => [b.line, b.subtitle])).toEqual([
      ['New', 'חדש'],
      ['New', 'חדש'],
    ]);
    expect(JSON.stringify(saved)).not.toContain('INJECTED');

    const shifted = { ...script, beats: [script.beats[0]!, { ...script.beats[1]!, toSecond: 14 }] };
    expect(answer(await shop.call('PUT', path, { script: shifted }))).toEqual([
      400,
      { error: 'shape_changed' },
    ]);
    expect(answer(await shop.call('PUT', path, {}))).toEqual([400, { error: 'invalid_body' }]);
    await shop.setFilm(film.id, { status: 'paid' });
    expect(answer(await shop.call('PUT', path, { script }))).toEqual([
      409,
      { error: 'not_editable' },
    ]);
  });

  it('rewrites from the same text, a few times', async () => {
    const { api, film, order } = await scripted();
    const rewrite = () => shop.call('POST', `${api}/films/${film.id}/rewrite`);
    for (let i = 1; i < MAX_SCRIPT_ATTEMPTS; i++) {
      expect((await viewOf(api)).films[0]!.canRewrite).toBe(true);
      const res = await rewrite();
      expect((res.body as OrderView).films[0]).toMatchObject({ status: 'draft', script: null });
      expect(answer(await rewrite())).toEqual([409, { error: 'not_rewritable' }]);
      await shop.scriptsWritten(order.id);
    }
    expect((await viewOf(api)).films[0]!.canRewrite).toBe(false);
    expect(answer(await rewrite())).toEqual([429, { error: 'too_many_attempts' }]);
    // The text is deleted after a week; the script stays.
    await shop.setFilm(film.id, { inputText: null });
    expect(answer(await rewrite())).toEqual([409, { error: 'not_rewritable' }]);
  });

  it('caps the scripts of a whole order', async () => {
    const { api, film, dani } = await scripted();
    const more = Array.from({ length: MAX_ORDER_SCRIPTS - 1 }, () => ({
      videoId: film.id,
      step: 'script' as const,
    }));
    await db.insert(generationJobs).values(more.slice(1));
    const both = [shop.film('loser', [dani.id]), shop.film('worst_trade', [dani.id])];
    expect(answer(await shop.writeScripts(api, both))).toEqual([
      429,
      { error: 'too_many_scripts' },
    ]);
    expect((await shop.writeScripts(api, both.slice(0, 1))).status).toBe(201);
    // One film with few tries of its own, in an order that has used all of its scripts.
    const [other] = (await viewOf(api)).films.filter((f) => f.kind === 'loser');
    await shop.setFilm(other!.id, { status: 'script_ready', script: scriptFor([dani.id]) });
    const res = await shop.call('POST', `${api}/films/${other!.id}/rewrite`);
    expect(answer(res)).toEqual([429, { error: 'too_many_scripts' }]);
  });

  it('films every ready script once however often it is pressed, and drops the text', async () => {
    const { api, dani, order } = await withCast({ product: 'birthday_film' });
    expect(answer(await shop.call('POST', `${api}/film`))).toEqual([
      409,
      { error: 'nothing_to_film' },
    ]);
    await shop.writeScripts(api, [shop.film('birthday', [dani.id])]);
    await shop.scriptsWritten(order.id);
    const presses = await Promise.all([1, 2, 3, 4].map(() => shop.call('POST', `${api}/film`)));
    expect(presses.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    const [film] = await db.select().from(videos).where(eq(videos.orderId, order.id));
    expect(film).toMatchObject({ status: 'paid', inputText: null, watermarked: false, scenes: 3 });
    const jobs = await jobsOf(film!.id, 'video');
    expect(jobs.map((j) => [j.scene, j.status])).toEqual([0, 1, 2].map((s) => [s, 'queued']));
  });

  it('starts one script per film when the button is pressed twice', async () => {
    const { api, dani, order } = await withCast();
    const films = [shop.film('champion', [dani.id])];
    const presses = await Promise.all([1, 2, 3].map(() => shop.writeScripts(api, films)));
    expect(presses.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await db.select().from(videos).where(eq(videos.orderId, order.id))).toHaveLength(1);
  });

  it('films each kind a limited number of times', async () => {
    const { api, dani, order } = await withCast();
    const films = [shop.film('champion', [dani.id])];
    for (let i = 0; i < MAX_FILMINGS_PER_KIND; i++) {
      expect((await shop.writeScripts(api, films)).status).toBe(201);
      await shop.scriptsWritten(order.id);
      const res = await shop.call('POST', `${api}/film`);
      expect(res.status).toBe(200);
      await shop.setFilm((res.body as OrderView).films[0]!.id, { status: 'failed' });
    }
    const tooMany = [429, { error: 'too_many_filmings' }];
    expect(answer(await shop.writeScripts(api, films))).toEqual(tooMany);
    await shop.setFilm((await viewOf(api)).films[0]!.id, {
      status: 'script_ready',
      script: scriptFor([dani.id]),
    });
    expect(answer(await shop.call('POST', `${api}/film`))).toEqual(tooMany);
    expect((await shop.writeScripts(api, [shop.film('loser', [dani.id])])).status).toBe(201);
  });

  it('delivers to both pages, and a cast member’s removal empties both', async () => {
    const { api, film, dani, order } = await scripted();
    expect((await viewOf(api)).watchUrl).toBeNull();
    const key = await shop.deliver(film.id);
    const view = await viewOf(api);
    expect(view.watchUrl).toBe(`${PUBLIC_URL}/w/${order.watchToken}`);
    expect(view.films[0]).toMatchObject({
      status: 'ready',
      title: 'המלך של הליגה',
      playUrl: `https://r2.test/get/${key}`,
      downloadUrl: `https://r2.test/get/${key}?name=${encodeURIComponent('המלך של הליגה.mp4')}`,
    });
    const watch = await shop.call('GET', `/w/${order.watchToken}`);
    expect(watch.status).toBe(200);
    expect(watch.text).toContain(`https://r2.test/get/${key}`);
    // Friends get the films, not the keys to the order.
    expect(watch.text).not.toContain(api.split('/').at(-1));

    await shop.call('POST', `${dani.manage}/videos/${film.id}/remove`);
    expect((await viewOf(api)).films[0]).toMatchObject({
      status: 'deleted',
      playUrl: null,
      downloadUrl: null,
      script: null,
      title: null,
    });
    expect((await shop.call('GET', `/w/${order.watchToken}`)).text).not.toContain(key);
  });

  it('keeps orders apart: one link never reaches another order’s films', async () => {
    const mine = await scripted();
    const theirs = await scripted();
    const script = scriptFor([theirs.dani.id]);
    for (const id of [theirs.film.id, 'not-a-uuid', crypto.randomUUID()]) {
      for (const res of [
        await shop.call('PUT', `${mine.api}/films/${id}/script`, { script }),
        await shop.call('POST', `${mine.api}/films/${id}/rewrite`),
      ]) {
        expect(answer(res)).toEqual([404, { error: 'not_found' }]);
      }
    }
    // The watch link isn't a key either.
    const api = `/shop/api/orders/${mine.order.watchToken}`;
    for (const res of [
      await shop.call('GET', api),
      await shop.writeScripts(api, []),
      await shop.call('POST', `${api}/film`),
      await shop.call('POST', `${api}/refund`),
      await shop.call('DELETE', api),
    ]) {
      expect(answer(res)).toEqual([404, { error: 'not_found' }]);
    }
    for (const path of ['/o', '/w', '/shop/return', '/shop/test-pay']) {
      expect((await shop.call('GET', `${path}/nope`)).status).toBe(404);
    }
  });

  it('deletes everything but the record of the sale, when nothing is filming', async () => {
    const { api, film, dani, token, order } = await scripted();
    for (const status of ['paid', 'generating'] as const) {
      await shop.setFilm(film.id, { status });
      expect(answer(await shop.call('DELETE', api))).toEqual([409, { error: 'filming' }]);
    }
    const key = await shop.deliver(film.id);
    expect(answer(await shop.call('DELETE', api))).toEqual([200, { ok: true }]);
    expect(shop.objects.has(key) || shop.objects.has(dani.key)).toBe(false);
    expect(await shop.rowOf(token)).toMatchObject({
      status: 'paid',
      email: null,
      userId: null,
      groupId: null,
      amountCents: 1499,
    });
    expect(await db.select().from(videos).where(eq(videos.orderId, order.id))).toHaveLength(0);
    expect(await db.select().from(faces).where(eq(faces.memberId, dani.id))).toHaveLength(0);
    expect(await db.select().from(videoCast).where(eq(videoCast.memberId, dani.id))).toEqual([]);
    for (const path of [api, `/o/${token}`, `/w/${order.watchToken}`, dani.manage]) {
      expect((await shop.call('GET', path)).status).toBe(404);
    }
  });
});
