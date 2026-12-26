import type { Page } from '../types.ts';

/** What the legal pages fill in. */
export type LegalContext = {
  /** A mailto link, or the words for it when no address is set. */
  contact: Page;
  controller: string | undefined;
  /** The seller's details, or nothing when they aren't set. */
  sellerBlock: Page | '';
  updated: { en: string; he: string };
};
