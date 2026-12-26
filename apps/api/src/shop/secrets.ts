import { createHash, timingSafeEqual } from 'node:crypto';

/** A secret for an order or watch link: 24 random bytes, 32 characters in a URL. */
export const newToken = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('base64url');

/** Compares in constant time; hashing first hides the length too. */
export function sameSecret(a: string, b: string): boolean {
  const hash = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}

/** Every route whose path carries a secret: the shop's, and the friends' manage links. */
const SECRET_PATHS = /(\/(?:o|w|m|shop\/return|shop\/test-pay|shop\/api\/orders)\/)[A-Za-z0-9_-]+/g;

/** The owner's code for a pretend order, in the address of a product page. */
const TEST_CODE = /([?&]test=)[^&#\s"'\\]+/g;

/** Takes the secrets out of any links in a text, so logs and Sentry can't open an order. */
export const withoutSecretLinks = (text: string) =>
  text.replace(SECRET_PATHS, '$1[secret]').replace(TEST_CODE, '$1[secret]');

/**
 * Cleans what Sentry adds by itself to an error: the address of the request, and its body and query,
 * which carry emails, what buyers wrote and the test code.
 */
export function withoutSecrets<T extends { request?: { data?: unknown; query_string?: unknown } }>(
  event: T,
): T {
  const clean = JSON.parse(withoutSecretLinks(JSON.stringify(event))) as T;
  delete clean.request?.data;
  delete clean.request?.query_string;
  return clean;
}

/**
 * What to log about an error. A failed query's own message lists its parameters, which here are
 * tokens, emails and what buyers wrote, so only the database's reason and the SQL are kept.
 */
export function loggable(err: unknown): Error {
  const e = err instanceof Error ? err : new Error(String(err));
  const { query, cause } = e as { query?: unknown; cause?: unknown };
  const reason = cause instanceof Error ? cause.message : undefined;
  const safe = new Error(
    withoutSecretLinks(
      typeof query === 'string' ? `query failed: ${reason ?? 'unknown'}: ${query}` : e.message,
    ),
  );
  safe.name = e.name;
  // The first lines of a stack repeat the message; the frames are what helps.
  const frames = (e.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  safe.stack = [`${safe.name}: ${safe.message}`, ...frames].join('\n');
  return safe;
}
