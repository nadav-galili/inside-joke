import { AI_PROVIDERS } from '@insidejoke/shared';
import { html } from 'hono/html';
import type { Page } from '../types.ts';
import type { LegalContext } from './context.ts';

export const privacyEn = ({ contact, controller, updated }: LegalContext): Page =>
  html`<h1>Privacy policy</h1>
    <p class="muted">Last updated ${updated.en}</p>
    <p>
      Inside Joke turns a moment from your group chat into a short comedy video starring you and
      your friends. You can use the app, or buy films on our website without an account. This page
      says what we collect to do that, who it goes to, and how to delete it.
    </p>

    <h2>What we collect</h2>
    <ul>
      <li>
        <b>Your account:</b> your email address, or the anonymous address Sign in with Apple gives
        us.
      </li>
      <li>
        <b>Selfies:</b> the photo you take of yourself, and the photo each friend adds of themselves
        from an invite link, with a record of the consent they gave. Nobody can add a photo of
        someone else.
      </li>
      <li>
        <b>Chat text:</b> the part of a group chat you paste to make a video. It can include
        messages from people who don't use Inside Joke, so only paste chats you're part of. We
        delete it as soon as you approve the script.
      </li>
      <li><b>Scripts and videos:</b> the script written from the chat, and the finished video.</li>
      <li>
        <b>Purchases:</b> a record of each video you buy, from Apple through RevenueCat. We never
        see your card.
      </li>
      <li>
        <b>Usage stats, unless you turn them off:</b> which screens you use, so we can improve the
        app. Untick "Share usage stats" on the consent screen or in Settings to stop them.
      </li>
      <li><b>Crash reports:</b> errors and the device details needed to fix them.</li>
      <li><b>Notification token:</b> to tell you when your video is ready.</li>
    </ul>

    <h2>If you buy on the website</h2>
    <ul>
      <li>
        <b>Your order:</b> the name you give it (a league's, or the birthday person's), your email
        address, what you bought, the amount, the date, your country (and state, if PayPal tells
        us), the payment's reference numbers, and which of our links you came from. There is no
        account: a secret link opens your order.
      </li>
      <li>
        <b>What you write for each film:</b> a few lines about what happened. We delete them when
        you press "Film it", and after 7 days otherwise. A copy of your draft stays in your own
        browser until the film is ready.
      </li>
      <li>
        <b>Selfies:</b> every person in a film, you included, adds their own from the invite link,
        with their name and a record of their consent.
      </li>
      <li>
        <b>Payment:</b> PayPal takes it on its own page. We never see your card or your PayPal
        password.
      </li>
      <li>
        <b>Visits:</b> we count how many times a page is opened each day and from which of our
        links. The counts say nothing about who you are. The website uses no cookies and no
        tracking.
      </li>
    </ul>

    <h2>Who it goes to</h2>
    <p>
      The app asks for your agreement before any chat text or photo leaves your phone. To make a
      video:
    </p>
    <ul>
      ${AI_PROVIDERS.map((p) => html`<li><b>${p.name}</b> gets ${p.receives}.</li>`)}
    </ul>
    <p>
      For films bought on the website, Anthropic gets the text you write about each film instead of
      chat text, with the order's name and the names of the cast. It doesn't get the selfies; the
      frames it checks come from the finished film.
    </p>
    <p>
      We also use Clerk for sign-in, Cloudflare R2 to store selfies and videos, Railway to run our
      servers, RevenueCat for purchases, Expo for notifications, PostHog for usage stats and Sentry
      for crash reports. For the website we use PayPal for payments and Resend for email. Each one
      handles the data only to provide its service to us. We don't sell your data, we don't use it
      for advertising, and we don't track you across other apps or websites.
    </p>

    <h2>Why we use it (legal basis)</h2>
    <ul>
      <li>
        <b>Making the videos you ask for</b> (account, scripts, videos, purchases, notifications,
        website orders and the emails about them): to provide the service you signed up for or
        bought (contract).
      </li>
      <li>
        <b>Selfies, and sending chat text and photos to the AI services:</b> your consent, given on
        the consent screen or the invite page. You can withdraw it at any time by removing your face
        or deleting your account.
      </li>
      <li>
        <b>Usage stats:</b> our legitimate interest in improving the app. You can object at any time
        with the "Share usage stats" switch.
      </li>
      <li>
        <b>Crash reports and the safety checks on scripts and videos:</b> our legitimate interest in
        keeping the app working and stopping harmful videos.
      </li>
    </ul>

    <h2>Where it's processed</h2>
    <p>
      Our providers are based in the United States, so your data is processed there. Transfers from
      the EU, UK and Switzerland rely on the EU-US Data Privacy Framework where the provider is
      certified, and otherwise on the European Commission's Standard Contractual Clauses.
    </p>

    <h2>How long we keep it</h2>
    <ul>
      <li>Chat text: until you approve the script, and at most 7 days if you never approve it.</li>
      <li>
        Selfies: until the person removes their face, or the group's creator deletes their account.
        The file is deleted within a day of that.
      </li>
      <li>
        Videos and scripts: until the video is deleted. The raw footage and its copies, ours and
        fal's, are deleted within about a day of the film being finished or deleted.
      </li>
      <li>
        Selfies added for a website order: 30 days after its films are delivered or 30 days after
        that selfie was added, whichever is later. They are deleted at once when the order is
        refunded or deleted, or when the person removes theirs.
      </li>
      <li>
        Films bought on the website: until the buyer deletes the order, or someone in a film removes
        it.
      </li>
      <li>A website order nobody paid for: 7 days, with its email address.</li>
      <li>Everything else in the app: until you delete your account.</li>
      <li>
        The record of a website sale (the order's name, what was bought, amount, date, country and
        payment numbers): as long as tax and accounting rules require, also after you delete the
        order. Your email address is deleted from it.
      </li>
      <li>
        Purchase records: Apple and RevenueCat keep them, as tax and accounting rules require, after
        you delete your account.
      </li>
      <li>
        Usage stats: kept by PostHog after you delete your account unless you ask us to delete them,
        which we do on request.
      </li>
    </ul>

    <h2>Your choices</h2>
    <ul>
      <li>Remove your face at any time in Settings. It can't be used in any new video.</li>
      <li>Delete any finished video you made from its screen.</li>
      <li>
        Friends who joined from an invite link can remove their face, or take down any video they're
        in, from the private link they got when they joined.
      </li>
      <li>
        Delete your account in Settings. It deletes your selfie, your groups with the friends'
        selfies in them, and every video you made.
      </li>
      <li>
        If you bought on the website, press "Delete everything" on your order page. It deletes the
        films, everyone's selfies, the scripts and your email address at once. If you lost the link,
        write to us from the email address you ordered with.
      </li>
    </ul>

    <h2>Age</h2>
    <p>Inside Joke is for people 18 and older.</p>

    <h2>Your rights</h2>
    <p>
      You can ask us for a copy of your data, to correct it, to delete it, to limit or object to how
      we use it, or to receive it in a portable format, and you can withdraw consent at any time.
      Write to ${contact}. If you're in the EU, UK or Switzerland, you can also complain to your
      local data protection authority.
    </p>

    <h2>Who we are</h2>
    <p>
      ${controller ? html`${controller} is` : html`We are`} responsible for your data (the data
      controller). Questions or requests about your data: ${contact}.
    </p>`;
