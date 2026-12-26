import { Hono } from 'hono';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { attachment, type Storage } from '../storage.ts';
import { sendFile } from './files.ts';

/** The keys this API and the worker make up; anything else could climb out of the folder. */
const SAFE_KEY = /^(?:faces|videos)(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;
/** A selfie is shrunk in the browser to far less. */
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** For development only: files on this disk, with plain links where R2 has signed ones. */
export function diskStorage(dir: string, publicUrl: string) {
  const fileOf = (key: string) => {
    if (!SAFE_KEY.test(key)) throw new Error(`unsafe storage key: ${key}`);
    return path.join(dir, key);
  };
  const urlOf = (key: string) => `${publicUrl}/dev/storage/${key}`;
  const put = async (key: string, bytes: Uint8Array) => {
    const file = fileOf(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  };

  const storage: Storage = {
    uploadUrl: async (key) => urlOf(key),
    readUrl: async (key, downloadName) =>
      urlOf(key) + (downloadName ? `?download=${encodeURIComponent(downloadName)}` : ''),
    exists: async (key) => (await stat(fileOf(key)).catch(() => null)) !== null,
    remove: async (key) => rm(fileOf(key), { force: true }),
  };

  const routes = new Hono();
  routes.put('/dev/storage/:key{.+}', async (c) => {
    const key = c.req.param('key');
    if (!SAFE_KEY.test(key)) return c.json({ error: 'bad_key' }, 400);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length > MAX_UPLOAD_BYTES) return c.json({ error: 'too_large' }, 413);
    await put(key, bytes);
    return c.body(null, 200);
  });
  routes.get('/dev/storage/:key{.+}', async (c) => {
    const key = c.req.param('key');
    const name = c.req.query('download');
    const sent = SAFE_KEY.test(key)
      ? await sendFile(c, fileOf(key), name ? { 'content-disposition': attachment(name) } : {})
      : null;
    return sent ?? c.json({ error: 'not_found' }, 404);
  });

  return {
    storage,
    routes,
    /** Puts a local file in storage, as the worker's upload would. */
    copyIn: async (key: string, from: string) => put(key, await readFile(from)),
  };
}
