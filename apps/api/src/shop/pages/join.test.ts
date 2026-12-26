import { faces, videos, type Db } from '@insidejoke/db';
import { FACE_CONSENT_VERSION_HE, type OrderView } from '@insidejoke/shared';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { openTestDb, PUBLIC_URL, testDbUrl, testShop } from '../test/kit.ts';

describe.skipIf(!testDbUrl)('invites and manage links of shop orders', () => {
  let db: Db;
  let shop: ReturnType<typeof testShop>;
  beforeAll(async () => {
    db = await openTestDb('pages');
    shop = testShop(db);
  });
  const inviteOf = async (api: string) =>
    ((await shop.call('GET', api)).body as OrderView).inviteUrl!.replace(PUBLIC_URL, '');

  it('speak the language of the order and offer camera and library', async () => {
    const he = await shop.paidOrder({ locale: 'he', name: 'ליגת יום ראשון' });
    const page = await shop.call('GET', await inviteOf(he.api));
    expect(page.status).toBe(200);
    expect(page.text).toContain('dir="rtl"');
    expect(page.text).toContain('ליגת יום ראשון');
    expect(page.text).toContain(`"consentTextVersion":"${FACE_CONSENT_VERSION_HE}"`);
    expect(page.text).toMatch(/id="camera"[^>]*capture="user"/);
    expect(page.text).toMatch(/id="library"(?![^>]*capture)/);
    const en = await shop.paidOrder();
    expect((await shop.call('GET', await inviteOf(en.api))).text).toContain('Sunday League');
  });

  it('stop working once the order is refunded', async () => {
    const { api } = await shop.paidOrder();
    const invite = await inviteOf(api);
    expect((await shop.call('POST', `${api}/refund`)).status).toBe(200);
    expect((await shop.call('GET', invite)).status).toBe(404);
    expect((await shop.call('POST', `${invite}/upload-url`)).status).toBe(404);
  });

  it('answer a wrong link in the visitor’s language', async () => {
    const he = await shop.call('GET', '/join/nope', undefined, { 'accept-language': 'he-IL,he' });
    expect(he.status).toBe(404);
    expect(he.text).toContain('dir="rtl"');
  });

  it('let a cast member take down a film and their face', async () => {
    const { api, order } = await shop.paidOrder();
    const maya = await shop.join(api, '<b>Maya</b>');
    const scripts = await shop.writeScripts(api, [shop.film('champion', [maya.id])]);
    expect(scripts.status).toBeLessThan(300);
    const [film] = await db.select().from(videos).where(eq(videos.orderId, order.id));
    await shop.setFilm(film!.id, { status: 'ready', r2Key: 'videos/x.mp4' });

    const page = await shop.call('GET', maya.manage);
    expect(page.text).toContain('&lt;b&gt;Maya&lt;/b&gt;');
    expect(page.text).toContain('Sunday League');
    await shop.call('POST', `${maya.manage}/videos/${film!.id}/remove`);
    const [gone] = await db.select().from(videos).where(eq(videos.id, film!.id));
    expect(gone!.status).toBe('deleted');

    await shop.call('POST', `${maya.manage}/remove`);
    const [face] = await db.select().from(faces).where(eq(faces.memberId, maya.id));
    expect(face!.revokedAt).not.toBeNull();
    expect((await shop.call('GET', maya.manage)).status).toBe(200);
  });
});
