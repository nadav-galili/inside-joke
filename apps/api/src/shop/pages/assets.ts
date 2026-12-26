import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

/** `apps/api/assets/shop`, from both `src` and `dist`. */
const ASSETS = new URL('../../../assets/shop/', import.meta.url);

const versions = new Map<string, string>();
/** The public address of an asset, with its content's hash so it can be cached for good. */
export function assetUrl(file: string): string {
  let version = versions.get(file);
  if (!version) {
    const bytes = readFileSync(new URL(file, ASSETS));
    version = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
    versions.set(file, version);
  }
  return `/shop/assets/${file}?v=${version}`;
}

export const hasAsset = (file: string) => existsSync(new URL(file, ASSETS));

/**
 * Styles and scripts kept as real files and written into the page, so a page is one request and
 * its parts can't be cached out of step with each other.
 */
const parts = new Map<string, string>();
export function inlineAssets(files: readonly string[]): string {
  return files
    .map((file) => {
      const text = parts.get(file) ?? readFileSync(new URL(`ui/${file}`, ASSETS), 'utf8');
      parts.set(file, text);
      return text;
    })
    .join('\n');
}
