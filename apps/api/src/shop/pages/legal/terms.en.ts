import { html } from 'hono/html';
import type { Page } from '../types.ts';
import type { LegalContext } from './context.ts';

export const termsEn = ({ contact, sellerBlock, updated }: LegalContext): Page =>
  html`<h1>Terms of use</h1>
    <p class="muted">Last updated ${updated.en}</p>
    <p>By using Inside Joke you agree to these terms.</p>
    <ul>
      <li>You must be 18 or older.</li>
      <li>
        Only add your own face. Every friend in a video adds their own selfie and agrees to be in
        it.
      </li>
      <li>
        Only paste chats you're part of, and don't make videos that harass, sexualise, threaten or
        mislead about a real person. We check finished videos and may refuse to deliver one.
      </li>
      <li>
        Videos are AI-generated comedy and are labelled that way. Don't remove the label or present
        a video as real footage.
      </li>
      <li>
        In the app, videos are bought one at a time through the App Store. If a paid video fails,
        you get the video back to use again. Refunds are handled by Apple.
      </li>
      <li>
        We may remove a video that a person in it asks us to take down, and close accounts that
        break these terms.
      </li>
      <li>The app is provided as is. Apple's standard licence agreement for apps also applies.</li>
    </ul>

    <h2>Films bought on the website</h2>
    <ul>
      <li>
        The price is the one shown on the product page, paid once, through PayPal. Everyone else in
        the film joins for free.
      </li>
      <li>
        We don't sell to buyers in the European Union, the European Economic Area or the United
        Kingdom yet. We check the payer's country before taking the money.
      </li>
      <li>
        The link to your order works like a key. Whoever has it can run the order, so keep it to
        yourself.
      </li>
      <li>
        Everyone in a film adds their own selfie and is 18 or older. A birthday film needs the
        birthday person's own selfie. If an award's winner doesn't add one, whoever did presents the
        award without them.
      </li>
      <li>
        Write about things you know, about people who won't be hurt by it. No real players, teams,
        leagues, films, shows or famous people.
      </li>
      <li>
        You read the scripts and can change them. Filming starts only when you press "Film it", and
        the films are usually ready within minutes of that.
      </li>
      <li>
        <b>Refunds:</b> until you press "Film it" you can cancel on your order page and get the full
        price back. After that we don't refund a change of mind, because the film is made for you
        and its cost is spent. A film that is faulty, or that we fail to deliver, is always
        refunded. If someone in a film takes it down, or removes their face, while it is being
        filmed, the cost is already spent and the order page can't refund it. Write to us and we'll
        look at it. <a href="/cancel">How to cancel an order</a>.
      </li>
      <li>
        The films are yours to keep and share for personal use. Anyone in a film can have it taken
        down, which removes it for everyone.
      </li>
      <li>Nothing here limits rights the law gives you as a consumer.</li>
    </ul>
    ${sellerBlock}
    <p>Contact: ${contact}.</p>`;
