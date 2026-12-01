'use client';

import type { ChainSlug } from '@fomeora/types';
import useSWR, { type SWRConfiguration } from 'swr';
import type { ZodType } from 'zod';

import { browserApiRequest } from './client';

/**
 * Typed, same-origin browser cache. Passing null disables the request. `chain` pins the request to
 * one chain instead of the visitor's chain cookie, which a cross-chain view needs.
 */
export function useApiResource<T>(
  path: string | null,
  schema: ZodType<T>,
  config?: SWRConfiguration<T, Error>,
  chain?: ChainSlug,
) {
  return useSWR<T, Error>(
    // The key keeps its original two-part shape unless a chain is pinned, because callers invalidate it directly.
    path ? (chain ? ['fomeora-api', path, chain] : ['fomeora-api', path]) : null,
    ([, requestPath, requestChain]: [string, string, string?]) =>
      browserApiRequest(requestPath, schema, requestChain ? { chain: requestChain as ChainSlug } : {}),
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      ...config,
    },
  );
}
