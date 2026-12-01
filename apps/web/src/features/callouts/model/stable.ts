import type { Callout } from './callout';

/**
 * What a position holds once the price leaves its range, which is the depeg risk of a stable pair.
 * Below the range every bin has been bought down to the base token; above it the position has sold
 * all base and holds the quote token.
 */
export function depegExposure(callout: Pick<Callout, 'pool'>): { below: string; above: string } {
  return { below: callout.pool.base, above: callout.pool.quote };
}

/** 24h fee over TVL as a percent string, or null when either input is missing or TVL is zero. */
export function feeTvlLabel(fee24h: string | null, tvl: string | null): string | null {
  if (fee24h === null || tvl === null) return null;
  const fee = Number(fee24h);
  const value = Number(tvl);
  if (!Number.isFinite(fee) || !Number.isFinite(value) || value <= 0 || fee < 0) return null;
  const pct = (fee / value) * 100;
  return `${pct.toFixed(pct < 0.01 ? 4 : pct < 1 ? 3 : 2)}%`;
}
