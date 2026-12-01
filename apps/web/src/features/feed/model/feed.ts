import type { ChainSlug } from '@fomeora/types';

import { calloutSide, type Callout } from '@/features/callouts/model/callout';

/** Feed tabs and filters (brief 7.1). The list itself maps to `GET /v1/feed?tab=`. */
export type FeedTab = 'callouts' | 'following' | 'best';
export type SideFilter = 'all' | 'quote' | 'base' | 'two-sided';

export const SIDE_FILTERS: readonly { value: SideFilter; label: string }[] = [
  { value: 'all', label: 'All sides' },
  { value: 'quote', label: 'Single-side quote' },
  { value: 'base', label: 'Single-side token' },
  { value: 'two-sided', label: 'Two-sided' },
];

export function filterBySide(callouts: readonly Callout[], side: SideFilter): Callout[] {
  return side === 'all' ? [...callouts] : callouts.filter(callout => calloutSide(callout) === side);
}

/** Which chain's callouts the feed shows: every enabled chain or one of them. */
export type FeedChainFilter = 'all' | ChainSlug;

/**
 * Merges per-chain callout lists into one newest-first list. Ties fall back to the id so the order
 * is stable across refreshes. Each chain keeps its own pagination, so this only merges what is loaded.
 */
export function mergeChainCallouts<T extends { id: string; createdAt: string }>(
  lists: readonly (readonly T[] | undefined)[],
  limit = Number.POSITIVE_INFINITY
): T[] {
  return lists
    .flatMap(list => list ?? [])
    .sort(
      (left, right) =>
        new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime() ||
        right.id.localeCompare(left.id)
    )
    .slice(0, limit);
}

/**
 * Best tab: open callouts by fee yield × in-range ratio (brief 7.3), quick exits
 * excluded.
 */
