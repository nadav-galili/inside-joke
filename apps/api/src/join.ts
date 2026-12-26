import {
  AI_CONSENT_VERSION,
  AI_PROVIDERS,
  APP_STORE_URL,
  FACE_CONSENT_TEXT,
  FACE_CONSENT_VERSION,
  joinGroupSchema,
  MAX_DISPLAY_NAME,
  MAX_GROUP_MEMBERS,
} from '@insidejoke/shared';
import { and, count, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { html, raw } from 'hono/html';
import { page } from './html.ts';
import {
  faces,
  groups,
  members,
  orders,
  reports,
  videoCast,
  videos,
  type Db,
} from '@insidejoke/db';
import { inlineAssets } from './shop/pages/assets.ts';
import { inviteNotFoundPage, joinPage, managePage, photoInputs } from './shop/pages/join.ts';
import { safeJson } from './shop/pages/layout.ts';
import { isInviteCode, isLinkToken } from './path-secrets.ts';
import { joinSelfiePrefix, newSelfieKey, type Storage } from './storage.ts';

const newManageToken = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url');

/**
 * The invite link a group creator shares in their real chat. A friend joins from it with their own
 * selfie and consent, without installing the app; this is the only way a friend's face gets in.
 */
export function joinRoutes(db: Db, storage: Storage, publicUrl: string) {
  const app = new Hono();

  /**
   * The web shop order a group was bought with, or undefined for a group made in the app.
   */
  async function orderOf(groupId: string) {
    const [order] = await db
      .select({
        locale: orders.locale,
        name: orders.name,
        product: orders.product,
        status: orders.status,
      })
      .from(orders)
      .where(eq(orders.groupId, groupId));
    return order;
  }

  /** The group behind an invite link that still takes people: not one of a cancelled order. */
  async function groupByCode(code: string) {
    if (!isInviteCode(code)) return undefined;
    const [group] = await db.select().from(groups).where(eq(groups.inviteCode, code));
    if (!group) return undefined;
    const order = await orderOf(group.id);
    return order && order.status !== 'paid' ? undefined : { ...group, order };
  }

  /** An invite link posted somewhere public can't fill a group with strangers. */
  async function isFull(groupId: string) {
    const [row] = await db
      .select({ n: count() })
      .from(members)
      .where(and(eq(members.groupId, groupId), ne(members.inviteStatus, 'left')));
    return (row?.n ?? 0) >= MAX_GROUP_MEMBERS;
  }

  app.get('/join/:code', async (c) => {
    const code = c.req.param('code');
    const group = await groupByCode(code);
    if (!group) {
      const hebrew = /^\s*(he|iw)\b/i.test(c.req.header('accept-language') ?? '');
      return c.html(inviteNotFoundPage(hebrew ? 'he' : 'en'), 404);
    }
    if (group.order) return c.html(joinPage(publicUrl, code, group.order));
    const providers = AI_PROVIDERS.map((p) => html`<li><b>${p.name}</b> gets ${p.receives}.</li>`);
    return c.html(
      page(
        `Join ${group.name}`,
        html`<p class="eyebrow">Casting call</p>
          <h1>Star in ${group.name}'s videos</h1>
          <p class="muted">
            Your friends make short, funny AI videos from moments in your group chat. Add your own
            selfie to be in them. Only you can add your face.
          </p>
          <form id="f" novalidate>
            <label for="name">Your name in the group</label>
            <input
              id="name"
              type="text"
              maxlength="${MAX_DISPLAY_NAME}"
              required
              autocomplete="given-name"
            />
            <p class="field" id="photo-label">Your selfie</p>
            <div role="group" aria-labelledby="photo-label">
              <div class="shot">
                <span id="hint">Just you, facing<br />the camera</span>
                <img id="preview" class="preview" hidden alt="Your selfie" />
              </div>
              ${photoInputs({ take: 'Take a selfie', choose: 'Choose from my photos' })}
            </div>
            <label class="check"
              ><input id="face" type="checkbox" required /> <span>${FACE_CONSENT_TEXT}</span></label
            >
            <label class="check"
              ><input id="ai" type="checkbox" required />
              <span
                >I agree that my data is sent to these AI services:
                <ul>
                  ${providers}
                </ul></span
              ></label
            >
            <label class="check"
              ><input id="adult" type="checkbox" required /> <span>I'm 18 or older.</span></label
            >
            <p class="muted">
              <a href="/privacy" target="_blank">Privacy policy</a> ·
              <a href="/terms" target="_blank">Terms of use</a>
            </p>
            <button id="go" type="submit">Join the cast</button>
            <p id="err" class="error" role="alert"></p>
          </form>
          <div id="done" hidden tabindex="-1">
            <p class="eyebrow">You're in the cast</p>
            <h1>See you on screen</h1>
            <p class="muted">You can now star in ${group.name}'s videos.</p>
            <p class="card">
              Keep this link. It lets you remove your face, or any video you're in, at any time:<br /><a
                id="manage"
                href="#"
              ></a>
            </p>
            <button id="copy" type="button" class="secondary">Copy the link</button>
            <p class="muted">
              Want to make your own?
              <a href="${APP_STORE_URL}">Get Inside Joke on the App Store</a>.
            </p>
          </div>
          <script type="application/json" id="page-data">
            ${raw(safeJson(joinData(code)))}
          </script>
          <script type="module">
            ${raw(inlineAssets(['kit.js', 'join.js']))};
          </script>`,
      ),
    );
  });

  app.post('/join/:code/upload-url', async (c) => {
    const group = await groupByCode(c.req.param('code'));
    if (!group) return c.json({ error: 'not_found' }, 404);
    // Checked before the upload too, so nobody uploads a selfie only to be turned away.
    if (await isFull(group.id)) return c.json({ error: 'group_full' }, 409);
    const key = newSelfieKey(joinSelfiePrefix(group.id));
    return c.json({ key, uploadUrl: await storage.uploadUrl(key) });
  });

  app.post('/join/:code', async (c) => {
    const group = await groupByCode(c.req.param('code'));
    if (!group) return c.json({ error: 'not_found' }, 404);
    const parsed = joinGroupSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'invalid_body' }, 400);
    const { displayName, key, consentTextVersion, aiConsentVersion } = parsed.data;
    if (!key.startsWith(joinSelfiePrefix(group.id))) return c.json({ error: 'invalid_key' }, 400);
    if (!(await storage.exists(key))) return c.json({ error: 'not_uploaded' }, 400);
    if (await isFull(group.id)) return c.json({ error: 'group_full' }, 409);
    const manageToken = newManageToken();
    await db.transaction(async (tx) => {
      const [member] = await tx
        .insert(members)
        .values({
          groupId: group.id,
          displayName,
          inviteStatus: 'joined',
          aiConsentVersion,
          manageToken,
        })
        .returning();
      await tx.insert(faces).values({ memberId: member!.id, r2Key: key, consentTextVersion });
    });
    return c.json({ manageUrl: `${publicUrl}/m/${manageToken}` }, 201);
  });

  async function memberByToken(token: string) {
    if (!isLinkToken(token)) return undefined;
    const [row] = await db
      .select({ member: members, groupName: groups.name })
      .from(members)
      .innerJoin(groups, eq(groups.id, members.groupId))
      .where(eq(members.manageToken, token));
    return row;
  }

  /** Videos this member is in that still exist, newest first. */
  async function videosOf(memberId: string) {
    return db
      .select({
        id: videos.id,
        script: videos.script,
        r2Key: videos.r2Key,
        createdAt: videos.createdAt,
      })
      .from(videoCast)
      .innerJoin(videos, eq(videos.id, videoCast.videoId))
      .where(
        and(
          eq(videoCast.memberId, memberId),
          inArray(videos.status, ['script_ready', 'paid', 'generating', 'ready']),
        ),
      )
      .orderBy(desc(videos.createdAt));
  }

  app.get('/m/:token', async (c) => {
    const token = c.req.param('token');
    const row = await memberByToken(token);
    if (!row) return c.html(page('Not found', html`<h1>This link isn't valid.</h1>`), 404);
    const [face] = await db
      .select()
      .from(faces)
      .where(and(eq(faces.memberId, row.member.id), isNull(faces.revokedAt)));
    const list = await videosOf(row.member.id);
    const order = await orderOf(row.member.groupId);
    if (order) {
      const person = { displayName: row.member.displayName, hasFace: Boolean(face) };
      const films = list.map(({ id, script, createdAt }) => ({
        id,
        title: script?.title ?? null,
        createdAt,
      }));
      return c.html(managePage(order, token, person, films));
    }
    const videoList = list.map(
      (v) =>
        html`<li>
          ${v.script?.title ?? 'Untitled video'}, ${v.createdAt.toISOString().slice(0, 10)}
          <form method="post" action="/m/${token}/videos/${v.id}/remove">
            <button type="submit" class="secondary">Remove this video</button>
          </form>
        </li>`,
    );
    return c.html(
      page(
        'Your face in Inside Joke',
        html`${
          face
            ? html`<p class="eyebrow">Your face</p>
                <h1>${row.member.displayName} in ${row.groupName}</h1>
                <p class="muted">Your selfie can be used in this group's new videos.</p>
                <form method="post" action="/m/${token}/remove">
                  <button type="submit" class="secondary">Remove my face</button>
                </form>`
            : html`<p class="eyebrow">Your face</p>
                <h1>Your face is removed</h1>
                <p class="muted">Nobody in ${row.groupName} can use it in a new video.</p>`
        }
        ${
          list.length > 0
            ? html`<h2>Videos you're in</h2>
                <p class="muted">Removing a video deletes it for everyone, at once.</p>
                <ul class="videos">
                  ${videoList}
                </ul>`
            : ''
        }`,
      ),
    );
  });

  /** A cast member takes a video they're in down. It is deleted at once and the request logged. */
  app.post('/m/:token/videos/:videoId/remove', async (c) => {
    const token = c.req.param('token');
    const row = await memberByToken(token);
    if (!row) return c.json({ error: 'not_found' }, 404);
    const mine = await videosOf(row.member.id);
    const video = mine.find((v) => v.id === c.req.param('videoId'));
    if (!video) return c.redirect(`/m/${token}`, 303);
    await db.transaction(async (tx) => {
      await tx
        .insert(reports)
        .values({ videoId: video.id, memberId: row.member.id, reason: 'cast_member_removal' });
      await tx
        .update(videos)
        .set({ status: 'deleted', inputText: null, r2Key: null })
        .where(eq(videos.id, video.id));
    });
    if (video.r2Key) await storage.remove(video.r2Key);
    return c.redirect(`/m/${token}`, 303);
  });

  /** Withdraws consent: the selfie is deleted and the member can't be cast again. */
  app.post('/m/:token/remove', async (c) => {
    const row = await memberByToken(c.req.param('token'));
    if (!row) return c.json({ error: 'not_found' }, 404);
    const active = await db
      .update(faces)
      .set({ revokedAt: new Date() })
      .where(and(eq(faces.memberId, row.member.id), isNull(faces.revokedAt)))
      .returning();
    await db.update(members).set({ inviteStatus: 'left' }).where(eq(members.id, row.member.id));
    await Promise.all(active.map((f) => storage.remove(f.r2Key)));
    return c.redirect(`/m/${c.req.param('token')}`, 303);
  });

  return app;
}

/** What the script needs on the app's own invites. */
const joinData = (code: string) => ({
  code,
  consentTextVersion: FACE_CONSENT_VERSION,
  aiConsentVersion: AI_CONSENT_VERSION,
  going: 'Joining…',
  copied: 'Copied',
  errors: {
    name: 'Fill in your name.',
    photo: 'Add a selfie first.',
    boxes: 'Please tick all three boxes.',
    bad_photo:
      "This browser can't open that photo. Take a new selfie here, or choose one saved as a JPEG.",
    group_full: 'This group is full, so the invite link no longer works.',
    not_found: "This invite link isn't valid any more.",
    rate_limited: 'Too many tries. Please wait a few minutes and try again.',
    other: 'Something went wrong. Please try again.',
  },
});
