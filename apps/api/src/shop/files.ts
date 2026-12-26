import type { Context } from 'hono';
import { getMimeType } from 'hono/utils/mime';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

type Range = { start: number; end: number };

/** One `bytes=` range within `size`, `null` for none we understand, or what is out of bounds. */
export function parseRange(header: string | undefined, size: number): Range | null | 'invalid' {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  // Several ranges, or another unit: the whole file is a correct answer to those.
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    // `bytes=-500` is the last 500 bytes.
    const length = Math.min(Number(match[2]), size);
    return length > 0 ? { start: size - length, end: size - 1 } : 'invalid';
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (match[2] && Number(match[2]) < start) return null;
  return start < size ? { start, end } : 'invalid';
}

/**
 * Sends a file from disk, or the part of it asked for: iOS Safari plays an mp4 only from a server
 * that answers its range requests with 206. Null when there is no such file. The path must already
 * be known to be safe.
 */
export async function sendFile(
  c: Context,
  path: string,
  headers: Record<string, string>,
): Promise<Response | null> {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return null;
  const { size } = info;
  const etag = `"${size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`;
  const base: Record<string, string> = {
    'content-type': getMimeType(path) ?? 'application/octet-stream',
    'accept-ranges': 'bytes',
    etag,
    ...headers,
  };
  if (c.req.header('if-none-match') === etag) return c.body(null, 304, base);

  // A range of an older version of the file must not be joined to this one.
  const ifRange = c.req.header('if-range');
  const range = ifRange && ifRange !== etag ? null : parseRange(c.req.header('range'), size);
  if (range === 'invalid') {
    return c.body(null, 416, { ...base, 'content-range': `bytes */${size}` });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  const length = String(end - start + 1);
  const status = range ? 206 : 200;
  const answer = {
    ...base,
    'content-length': length,
    ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
  };
  if (c.req.method === 'HEAD' || size === 0) return c.body(null, status, answer);
  const stream = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
  return c.body(stream, status, answer);
}
