import 'server-only';

import { CHAIN_LIST } from '@fomeora/types';

import { currentServerChain, withChain } from './chain-context';
import { FomeoraApiError } from './server';

/**
 * Runs `load` on the visitor's chain first, then on every other chain while it answers 404.
 *
 * Callout ids are globally unique and their public links are shared outside the app, where no chain
 * cookie exists, so the chain has to be discovered rather than assumed. The whole `load` runs on
 * one chain at a time so related reads (callout and its assets) never mix chains.
 */
export async function resolveOnAnyChain<T>(load: () => Promise<T>): Promise<T> {
  const first = currentServerChain();
  const order = [first, ...CHAIN_LIST.map(chain => chain.slug).filter(slug => slug !== first)];
  let notFound: FomeoraApiError | null = null;
  for (const slug of order) {
    try {
      return await withChain(slug, load);
    } catch (error) {
      if (error instanceof FomeoraApiError && error.status === 404) {
        notFound ??= error;
        continue;
      }
      throw error;
    }
  }
  throw notFound ?? new FomeoraApiError(404, 'NOT_FOUND');
}
