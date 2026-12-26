export type Mail = { to: string; subject: string; text: string };
export type SendMail = (mail: Mail) => Promise<void>;

/**
 * Sends through Resend. Without a key it does nothing: the buyer still has the order link on
 * screen. It never throws, because a missed email must not undo a payment or a film.
 */
export function resendMailer(
  config: { apiKey: string | undefined; from: string | undefined },
  send: typeof fetch = fetch,
): SendMail {
  const { apiKey, from } = config;
  if (!apiKey || !from) return async () => {};
  return async ({ to, subject, text }) => {
    try {
      const res = await send('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
      if (!res.ok) console.error(`email failed: ${res.status}`);
    } catch (e) {
      console.error('email failed', e);
    }
  };
}
