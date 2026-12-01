'use client';

import { ApiPoolStatsSchema } from '@fomeora/types';

import { useApiResource } from '@/lib/api/useApiResource';

import { type Callout } from '../model/callout';
import { depegExposure, feeTvlLabel } from '../model/stable';

/**
 * Stable-pair context for a callout: historical fee/TVL for the pool and which asset the position
 * ends up holding when the price leaves its range. Rendered only for tight-bin pools.
 */
export function StableCalloutNotes({ callout }: { callout: Callout }) {
  const stats = useApiResource(`/v1/pools/${callout.pool.address}/stats`, ApiPoolStatsSchema, {
    refreshInterval: 5 * 60_000,
  });
  const feeTvl = stats.data ? feeTvlLabel(stats.data.fee24hQuote, stats.data.tvlQuote) : null;
  const exposure = depegExposure(callout);

  return (
    <dl className="t-label grid gap-1 px-3.5 pb-3 text-muted">
      <div className="flex flex-wrap gap-x-2">
        <dt>Fee/TVL 24h</dt>
        <dd className="text-fg">{feeTvl ?? 'n/a'} · historical, not APY</dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt>Depeg exposure</dt>
        <dd className="text-fg">
          below range → all {exposure.below} · above range → all {exposure.above}
        </dd>
      </div>
    </dl>
  );
}
