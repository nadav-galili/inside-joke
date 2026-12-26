import type { ShopLocale } from '@insidejoke/shared';
import { html } from 'hono/html';
import type { Page } from '../types.ts';
import type { LegalContext } from './context.ts';

/** The support page and how to cancel an order, in both languages. */
export const supportPage: Record<ShopLocale, (ctx: LegalContext) => Page> = {
  en: ({ contact, sellerBlock }) =>
    html`<h1>Support</h1>
      <p>Need help with Inside Joke, or want a video taken down? Write to ${contact}.</p>
      <p>
        Friends who joined from an invite link can remove their face, or any video they're in, from
        the private link they got when they joined.
      </p>
      <h2>Films bought on the website</h2>
      <ul>
        <li>
          <b>Lost your order link?</b> It's in the email we sent when you paid. If you can't find
          it, write to us from the same email address.
        </li>
        <li>
          <b>A film failed?</b> Start it over on your order page, at no cost. If it fails again,
          write to us and we refund it.
        </li>
        <li><b>Changed your mind?</b> See <a href="/cancel">how to cancel an order</a>.</li>
        <li>
          <b>Want it all gone?</b> Press "Delete everything" at the bottom of your order page.
        </li>
      </ul>
      ${sellerBlock}
      <p>
        <a href="/privacy">Privacy policy</a> · <a href="/terms">Terms of use</a> ·
        <a href="/cancel">Cancel an order</a>
      </p>`,
  he: ({ contact, sellerBlock }) =>
    html`<h1>תמיכה</h1>
      <p>צריכים עזרה עם Inside Joke, או רוצים שסרטון יוסר? כתבו לנו: ${contact}.</p>
      <p>
        מי שהצטרף מקישור הזמנה יכול להסיר את הפנים שלו, או כל סרטון שהוא מופיע בו, מהקישור הפרטי
        שקיבל כשהצטרף.
      </p>
      <h2>סרטים שנקנו באתר</h2>
      <ul>
        <li>
          <b>איבדתם את הקישור להזמנה?</b> הוא במייל ששלחנו אחרי התשלום. אם לא מצאתם, כתבו לנו מאותה
          כתובת אימייל.
        </li>
        <li>
          <b>סרט לא הצליח?</b> אפשר להתחיל אותו מחדש בעמוד ההזמנה, בלי תשלום נוסף. אם זה קורה שוב,
          כתבו לנו ונחזיר עליו את הכסף.
        </li>
        <li><b>התחרטתם?</b> הנה <a href="/he/cancel">איך מבטלים עסקה</a>.</li>
        <li><b>רוצים שהכול יימחק?</b> לחצו על ״למחוק הכול״ בתחתית עמוד ההזמנה.</li>
      </ul>
      ${sellerBlock}
      <p>
        <a href="/he/privacy">מדיניות פרטיות</a> · <a href="/he/terms">תנאי שימוש</a> ·
        <a href="/he/cancel">ביטול עסקה</a>
      </p>`,
};

export const cancelPage: Record<ShopLocale, (ctx: LegalContext) => Page> = {
  en: ({ contact, sellerBlock }) =>
    html`<h1>Cancel an order</h1>
      <p>
        Until you press "Film it", you can cancel an order from the website and get the full price
        back.
      </p>
      <h2>By yourself, right now</h2>
      <ol>
        <li>Open your order link. It's in the email we sent when you paid.</li>
        <li>Go to "Change of plans" at the bottom of the page.</li>
        <li>Press "Cancel and get my money back", and confirm.</li>
      </ol>
      <p>The refund goes back the way you paid, through PayPal.</p>
      <h2>By writing to us</h2>
      <p>
        Write to ${contact} from the email address you ordered with, and give the order number from
        your receipt if you have it. We cancel it for you on the same terms.
      </p>
      <h2>After filming has started</h2>
      <p>
        The film is made for you and its cost is spent, so we don't refund a change of mind. A film
        that is faulty, or that we fail to deliver, is always refunded: write to us. If someone in a
        film takes it down, or removes their face, while it is being filmed, the cost is already
        spent and the order page can't refund it. Write to us and we'll look at it. Nothing here
        limits rights the law gives you as a consumer.
      </p>
      <h2>Videos bought in the app</h2>
      <p>Those are sold by Apple, and Apple handles their refunds.</p>
      ${sellerBlock}`,
  he: ({ contact, sellerBlock }) =>
    html`<h1>ביטול עסקה</h1>
      <p>עד שלוחצים על ״לצלם״ אפשר לבטל הזמנה מהאתר ולקבל את כל הכסף בחזרה.</p>
      <h2>לבד, עכשיו</h2>
      <ol>
        <li>פותחים את הקישור להזמנה. הוא במייל ששלחנו אחרי התשלום.</li>
        <li>יורדים אל ״שינוי בתוכניות״ בתחתית העמוד.</li>
        <li>לוחצים על ״לבטל ולקבל את הכסף בחזרה״, ומאשרים.</li>
      </ol>
      <p>הכסף חוזר באותה דרך שבה שילמתם, דרך PayPal.</p>
      <h2>בפנייה אלינו</h2>
      <p>
        כתבו לנו: ${contact}, מכתובת האימייל שאיתה הזמנתם, וציינו את מספר ההזמנה מהקבלה אם יש לכם
        אותו. נבטל בשבילכם באותם תנאים.
      </p>
      <h2>אחרי שהצילומים התחילו</h2>
      <p>
        הסרט נוצר במיוחד בשבילכם והעלות שלו כבר שולמה, ולכן אין החזר על חרטה. על סרט פגום, או סרט
        שלא הצלחנו לספק, תמיד מחזירים את הכסף: כתבו לנו. אם מי שמופיע בסרט מסיר אותו, או מסיר את
        הפנים שלו, בזמן הצילום, העלות כבר שולמה ועמוד ההזמנה לא יכול להחזיר את הכסף. כתבו לנו ונבדוק
        את זה. אין באמור כאן כדי לגרוע מזכויות שהחוק נותן לכם כצרכנים.
      </p>
      <h2>סרטונים שנקנו באפליקציה</h2>
      <p>אותם מוכרת Apple, והיא מטפלת בהחזרים.</p>
      ${sellerBlock}`,
};
