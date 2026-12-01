import { PRICE_SCALE, priceFromBinX18 } from '@fomeora/sdk';

/** Pools with a bin step this small are treated as stable pairs expected to trade near 1.0. */
export const STABLE_BIN_STEP_MAX_BPS = 5;

export interface PegDeviation {
  /** Absolute distance of the active-bin price from 1.0, in basis points. */
  bps: number;
  /** Which pool token trades at a discount: X when its price in Y is below 1, otherwise Y. */
  discounted: 'X' | 'Y';
}

/**
 * Distance of a stable pool's price from its 1.0 peg, or null when the pool is not a tight-bin DLMM
 * or has no active bin. The pair is assumed to be USD-pegged on both sides, which holds for the
 * stable pairs this view targets; it is meaningless for volatile pairs, so those return null.
 */
export function pegDeviation(input: {
  type: 'DLMM' | 'DAMM';
  activeBin: number | null;
  binStep: number;
}): PegDeviation | null {
  if (input.type !== 'DLMM' || input.activeBin === null) return null;
  if (input.binStep <= 0 || input.binStep > STABLE_BIN_STEP_MAX_BPS) return null;
  const price = Number(priceFromBinX18(input.activeBin, input.binStep)) / Number(PRICE_SCALE);
  if (!Number.isFinite(price) || price <= 0) return null;
  return { bps: Math.round(Math.abs(price - 1) * 10_000), discounted: price < 1 ? 'X' : 'Y' };
}
