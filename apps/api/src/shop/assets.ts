import { Hono } from 'hono';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendFile } from './files.ts';

/** `apps/api/assets/shop`: two levels up from both `src/shop` and the built `dist/shop`. */
export const SHOP_ASSETS_DIR = fileURLToPath(new URL('../../assets/shop/', import.meta.url));

/** Plain names in plain folders, so a path can't climb out or reach a dotfile. */
const SAFE_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/**
 * The shop's pictures and sample films. The pages add `?v=<content hash>`, which makes an address
 * good forever; one without it is kept a week.
 */
export function assetRoutes(dir = SHOP_ASSETS_DIR) {
  const app = new Hono();
  app.get('/:file{.+}', async (c) => {
    const file = c.req.param('file');
    const sent = SAFE_PATH.test(file)
      ? await sendFile(c, path.join(dir, file), {
          'cache-control': c.req.query('v')
            ? 'public, max-age=31536000, immutable'
            : 'public, max-age=604800, stale-while-revalidate=86400',
          // Link previews and other sites may show them.
          'cross-origin-resource-policy': 'cross-origin',
        })
      : null;
    return sent ?? c.json({ error: 'not_found' }, 404);
  });
  return app;
}
