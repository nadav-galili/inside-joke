# The web shop

Anyone can buy a film of their friends from a browser, with no app and no account. The API serves the
shop; the worker makes the films with the same pipeline as the app's.

## How an order works

1. The buyer picks a product (`packages/shared/src/shop.ts`), gives a name and an email, and pays.
2. Paying creates a `users` row (`clerk_user_id` = `web:<order id>`), a group named after the order,
   and sends the buyer to `/o/<token>`. Whoever holds that secret link runs the order.
3. The order page shows the invite link (`/join/<code>`, the same page the app uses). Everyone in a
   film, the buyer too, adds their own selfie and consent there. There is no other way to add a face.
4. For each film the buyer writes a few lines, picks a genre and a cast. One star is enough. If an
   award's winner added no selfie, whoever did presents it in their absence. A birthday film always
   needs its birthday person in the cast.
5. The worker writes the scripts. The buyer can edit lines or ask for a rewrite.
6. "Film it" approves every script, deletes the text, and starts filming. Until then the buyer can
   cancel for a full refund, by themselves.
7. The films appear on `/o/<token>` and on `/w/<watch token>`, the page to send to everyone.

A film with `scenes` > 1 is several 15-second takes: one `video` job per take (`generation_jobs.scene`),
then one `finish` job that joins them.

## Routes

All bodies are JSON. Errors are `{ "error": "<code>" }`. Views are `OrderView` and `ShopFilmView`.
Every `:token` route answers 404 `not_found` for an unknown token, and for an order its buyer deleted.
Any route can answer 429 `rate_limited`, with `Retry-After`.

| Route                                                                   | Does                                                                                                                                                                                                                 | Errors                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`, `/league`, `/birthday` and `/he`, `/he/league`, `/he/birthday` | Shop pages                                                                                                                                                                                                           |                                                                                                                                                                                                                                           |
| `POST /shop/api/orders`                                                 | `createOrderSchema` → 201 `{ orderToken, checkoutUrl }`                                                                                                                                                              | 400 `invalid_body`; 403 `test_code_required`, `bad_test_code`; 502 `payment_unavailable`                                                                                                                                                  |
| `GET /shop/return/:token`                                               | The buyer comes back from paying: checks the payer's country, takes the payment once, 303 to `/o/:token`. A payment the provider is still reviewing goes there too, with the order `pending` until its event arrives | a page saying why not: not paid, or a blocked country (nothing is charged)                                                                                                                                                                |
| `POST /webhooks/paypal`                                                 | Verified events; repeats change nothing                                                                                                                                                                              | 401 `bad_signature`; 503 `try_again` when PayPal should send it again                                                                                                                                                                     |
| `GET /o/:token`                                                         | The buyer's page                                                                                                                                                                                                     |                                                                                                                                                                                                                                           |
| `GET /shop/api/orders/:token`                                           | `OrderView`                                                                                                                                                                                                          |                                                                                                                                                                                                                                           |
| `POST /shop/api/orders/:token/scripts`                                  | `writeScriptsSchema`: starts, or starts over, the films named → 201 `OrderView`                                                                                                                                      | 400 `invalid_body`, `wrong_film` (kind not in the product, or twice), `star_required` (birthday with no star), `star_not_in_cast`; 409 `not_paid`, `cast_without_consent`, `already_filming`; 429 `too_many_scripts`, `too_many_filmings` |
| `PUT /shop/api/orders/:token/films/:id/script`                          | `updateScriptSchema`: lines and subtitles only → `OrderView`                                                                                                                                                         | 400 `invalid_body`, `shape_changed`; 409 `not_editable`                                                                                                                                                                                   |
| `POST /shop/api/orders/:token/films/:id/rewrite`                        | A fresh script from the same text → `OrderView`                                                                                                                                                                      | 409 `not_rewritable`; 429 `too_many_attempts`, `too_many_scripts`                                                                                                                                                                         |
| `POST /shop/api/orders/:token/film`                                     | Approves every `script_ready` film and starts filming → `OrderView`                                                                                                                                                  | 409 `not_paid`, `nothing_to_film`, `cast_without_consent`; 429 `too_many_filmings`                                                                                                                                                        |
| `POST /shop/api/orders/:token/refund`                                   | Full refund, while no film is `paid` or `generating`, none was ever `ready` and nobody in one ended its filming → `OrderView`                                                                                        | 409 `not_paid`, `not_refundable`; 502 `payment_unavailable`                                                                                                                                                                               |
| `DELETE /shop/api/orders/:token`                                        | Deletes the films, selfies, group and email; keeps the sale record → `{ ok: true }`                                                                                                                                  | 409 `filming` while a film is `paid` or `generating`, `payment_pending` while PayPal holds the payment                                                                                                                                    |
| `GET /w/:watchToken`                                                    | Watch page for everyone; every ready film                                                                                                                                                                            | 404 page                                                                                                                                                                                                                                  |
| `GET /shop/stats`                                                       | `Authorization: Bearer $SHOP_ADMIN_TOKEN`: visits, checkouts, paid orders, films delivered, refunds; test orders apart                                                                                               | 401, 404 when no token is set                                                                                                                                                                                                             |

An order can start a film over (`/scripts` again) while it is `script_ready`, `failed` or `deleted`,
never while it is a `draft`, `paid`, `generating` or `ready`. The old row becomes `deleted`.
A refunded order answers `not_paid` to every change, shows no films, and its selfies are deleted.

## Payment

`PaymentProvider` in `apps/api/src/shop/payments.ts` has two implementations. `SHOP_PAYMENTS` picks:

- unset: the shop is off. `/`, `/league` and the rest answer 404, as before the shop.
- `test`: a pretend payment page at `/shop/test-pay/:token`. No money moves; orders are marked `test`.
- `paypal`: PayPal Orders v2, with `PAYPAL_ENV` (`sandbox` or `live`), `PAYPAL_CLIENT_ID`,
  `PAYPAL_CLIENT_SECRET` and `PAYPAL_WEBHOOK_ID`.
  Also needs `SHOP_SELLER_NAME`, `SHOP_SELLER_ID`, `SHOP_SELLER_ADDRESS`, `SHOP_SELLER_PHONE` and
  `SHOP_SUPPORT_EMAIL`.

A shop that is set up wrong, or only in part, stays off with a log line that starts with
`the shop stays off` and names the variables. It never stops the API, which also serves the app.

A payment counts once, however it arrives: the return page and the webhook both go through one
function that locks the order row. No sale to the EU, EEA or UK (`BLOCKED_COUNTRIES`): the payer's
country is read after they approve and before the money is taken.

PayPal's events can be late or lost, so every 3 minutes the API also asks PayPal about pending orders
from the last 6 hours. A buyer who paid and closed the page still gets their order.

### Languages

`SHOP_LOCALES` is the languages the shop sells in: `en` (the default) or `en,he`. Pages of a language
that isn't on it lead to the English ones, and orders in it are refused. Orders already made keep their
language, and the legal pages stay in both. Hebrew sells in shekels.

### Pretend orders on a public server

A pretend order makes real films, which cost money, so with `NODE_ENV=production` it needs the owner's
`SHOP_TEST_CODE`:

- `SHOP_PAYMENTS=test` without a code: the shop stays off, with a log line. With one, the pages open,
  but only an order that carries the code is accepted (403 `test_code_required`).
- `SHOP_PAYMENTS=paypal` with `PAYPAL_ENV=sandbox` is play money, so the same holds: no code, no shop,
  and every order needs the code and is recorded as `test`. The payment itself goes through PayPal's
  sandbox, webhook included.
- `SHOP_PAYMENTS=paypal` with `PAYPAL_ENV=live` and a code: opening `/league?test=CODE` (or any product page) lets the owner
  place a pretend order beside the real ones. Everyone else pays.

The page sends the code back as `testCode` in `POST /shop/api/orders`. A wrong code on the page shows
the normal page; in an order it is 403 `bad_test_code`. After 5 wrong tries in 10 minutes an IP is
refused even with the right one. Visits with a code aren't counted, and test orders carry no source
and stay out of revenue and sales. The code is removed from what the API logs and sends to Sentry.

### Refunds

The buyer refunds an order alone, in full, until filming starts or if filming failed before any film
was ready. Once any film was ready it is the owner's call, whatever happened to that film since. That
includes a pack where one film arrived and another failed.

It is also the owner's call once someone in a film took it down, or removed their face, while it was
being filmed: the filming was paid for, and that someone can be the buyer. A film that failed by itself
stays refundable, started over or not. These buyers are told to write to support.

The owner refunds in PayPal:

1. Find the payment in PayPal's activity. Its description ends with the order number, `IJ-…`, which
   the buyer has on the order page and in the email.
2. Choose "Refund" and send back the **full** amount.
3. Nothing to do in the shop: PayPal's event marks the order `refunded` and deletes its films, selfies
   and links.

A partial refund changes nothing in the shop: the buyer keeps the films. A chargeback
(`PAYMENT.CAPTURE.REVERSED`) ends the order like a full refund.

## Going live

1. Deploy the API with `SHOP_PAYMENTS` unset. It runs the migrations when it starts.
2. Deploy the worker. It needs the new tables, and the old one doesn't know shop orders.
3. Only when the new worker runs and the old one has stopped, set the shop's variables and
   `SHOP_PAYMENTS` on the API. Its log then says `shop payments: paypal`, or why the shop stays off.

## Rules the shop keeps

- Faces only from the person's own selfie, with recorded consent; everyone is 18 or older.
- The AI providers are named beside the button before any text is sent, and on the invite page.
- Text is deleted when the buyer presses "Film it", and after 7 days otherwise. The API never returns it.
- Genres only. No real films, teams, leagues, logos or players: not in our copy, not in prompts.
- If anyone in a film removes it, it is gone for everyone at once, from both pages.
- Selfies of an order are deleted `SHOP_SELFIE_DAYS` after delivery or their own upload, whichever is later.
