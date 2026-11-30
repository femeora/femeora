import 'server-only';

import { AsyncLocalStorage } from 'node:async_hooks';

import type { ChainSlug } from '@fomeora/types';
import { cookies } from 'next/headers';

import { CHAIN_COOKIE, parseChainSlug } from '@/lib/chain';

const storage = new AsyncLocalStorage<ChainSlug>();

/** Runs server reads against an explicit chain, such as the one named by a pool URL. */
export function withChain<T>(slug: ChainSlug, run: () => T): T {
  return storage.run(slug, run);
}

/** The explicit chain if one is set, otherwise the visitor's chain cookie. */
export function currentServerChain(): ChainSlug {
  const explicit = storage.getStore();
  if (explicit) return explicit;
  try {
    return parseChainSlug(cookies().get(CHAIN_COOKIE)?.value);
  } catch {
    return parseChainSlug(undefined);
  }
}
