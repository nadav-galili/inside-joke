/**
 * The shapes of the secrets in our links. Anything else in a path can't be one of ours, and some of
 * it (a NUL, broken UTF-8) Postgres refuses with an error instead of finding nothing, so the shape is
 * checked before any query.
 */

/** Order, watch and manage links: 24 random bytes in base64url. */
export const isLinkToken = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Za-z0-9_-]{32}$/.test(value);

/** Invite links: 9 random bytes in base64url (`newInviteCode`). */
export const isInviteCode = (value: string | undefined): value is string =>
  value !== undefined && /^[A-Za-z0-9_-]{12}$/.test(value);
