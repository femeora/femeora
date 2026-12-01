import type { BinShape } from '@/types/callout';

/** Which tokens a range needs (brief 8.3 side label). */
export type RangeSide = 'quote' | 'base' | 'two-sided';

export interface RangeInput {
  /** Lower bound as % from the current price, e.g. -35. */
  minPct: number;
  /** Upper bound as % from the current price, e.g. 80. */
  maxPct: number;
}

export interface Preset extends RangeInput {
  id: 'buy-the-dip' | 'sell-into-strength' | 'fee-farm' | 'peg-farm' | 'depeg-buyer' | 'peg-defender';
  label: string;
  shape: BinShape;
  hint: string;
}

export const DEFAULT_POSITION_PRESET_ID: Preset['id'] = 'fee-farm';

// PositionManagerV2 rejects batches larger than 61 bins.
export const RANGE_LIMITS = { minPct: -99, maxPct: 900, maxBins: 61 } as const;

/** Presets from brief 8.3. */
export const PRESETS: readonly Preset[] = [
  {
    id: 'buy-the-dip',
    label: 'Buy the dip',
    shape: 'bid-ask',
    minPct: -20,
    maxPct: -1,
    hint: 'Single-side quote below price',
  },
  {
    id: 'sell-into-strength',
    label: 'Sell into strength',
    shape: 'bid-ask',
    minPct: 1,
    maxPct: 20,
    hint: 'Single-side token above price',
  },
  {
    id: 'fee-farm',
    label: 'Fee farm',
    shape: 'curve',
    minPct: -20,
    maxPct: 20,
    hint: 'Two-sided around price',
  },
];

/**
 * Stable-pair presets (Plasma brief 3.2), used on tight-bin pools. Ranges are percentages from the
 * peg and are fitted to the 61-bin cap per bin step, so wide presets shrink on 1 bp pools.
 */
export const STABLE_PRESETS: readonly Preset[] = [
  {
    id: 'peg-farm',
    label: 'Peg farm',
    shape: 'curve',
    minPct: -0.1,
    maxPct: 0.1,
    hint: 'Tight, two-sided around the peg',
  },
  {
    id: 'depeg-buyer',
    label: 'Depeg buyer',
    shape: 'bid-ask',
    minPct: -0.5,
    maxPct: -0.1,
    hint: 'Quote-side bids below the peg',
  },
  {
    id: 'peg-defender',
    label: 'Peg defender',
    shape: 'spot',
    minPct: -1,
    maxPct: 1,
    hint: 'Wide and even, capped by bin limit',
  },
];

/** Stable presets apply to tight-bin pools only; wider bin steps belong to volatile pairs. */
export const STABLE_POOL_MAX_BIN_STEP_BPS = 5;

/**
 * DLMM single-sided rule (brief 9.1): bins below the active bin hold only the
 * quote token, bins above hold only the base token.
 */
export function rangeSide({ minPct, maxPct }: RangeInput): RangeSide {
  if (maxPct <= 0) return 'quote';
  if (minPct >= 0) return 'base';
  return 'two-sided';
}

/** Number of bins spanned by the range for a given bin step. */
export function binCount({ minPct, maxPct }: RangeInput, binStepBps: number): number {
  if (maxPct <= minPct || minPct <= -100 || binStepBps <= 0) return 0;
  const { lowerOffset, upperOffset } = rangeBinOffsets({ minPct, maxPct }, binStepBps);
  return Math.max(0, upperOffset - lowerOffset + 1);
}

/** Exact inclusive offsets used by the API's percentage-compatible range path. */
export function rangeBinOffsets({ minPct, maxPct }: RangeInput, binStepBps: number): {
  lowerOffset: number;
  upperOffset: number;
} {
  if (!Number.isFinite(minPct) || !Number.isFinite(maxPct) || minPct <= -100 || maxPct <= minPct || binStepBps <= 0) {
    throw new RangeError('INVALID_RANGE');
  }
  const step = Math.log1p(binStepBps / 10_000);
  const lower = Math.log1p(minPct / 100) / step;
  const upper = Math.log1p(maxPct / 100) / step;
  // Percentages derived from exact bins can land a few ulps to either side of
  // an integer after an inverse base/quote transform. Preserve that bin.
  const epsilon = 1e-9;
  return {
    lowerOffset: Math.ceil(lower - epsilon),
    upperOffset: Math.floor(upper + epsilon),
  };
}

/** Convert the visible range into the exact inclusive bins submitted on-chain. */
export function rangeBinBounds(activeBin: number, range: RangeInput, binStepBps: number): {
  lowerBin: number;
  upperBin: number;
} {
  const { lowerOffset, upperOffset } = rangeBinOffsets(range, binStepBps);
  const lowerBin = activeBin + lowerOffset;
  const upperBin = activeBin + upperOffset;
  if (lowerBin < -10_000 || upperBin > 10_000 || lowerBin > upperBin || upperBin - lowerBin + 1 > RANGE_LIMITS.maxBins) {
    throw new RangeError('INVALID_RANGE');
  }
  return { lowerBin, upperBin };
}

/** Derive display percentages from exact inclusive bins around an active bin. */
export function rangeFromBinBounds(
  activeBin: number,
  bounds: { lowerBin: number; upperBin: number },
  binStepBps: number,
): RangeInput {
  if (bounds.lowerBin > bounds.upperBin || binStepBps <= 0) throw new RangeError('INVALID_RANGE');
  const step = 1 + binStepBps / 10_000;
  return {
    minPct: (Math.pow(step, bounds.lowerBin - activeBin) - 1) * 100,
    maxPct: (Math.pow(step, bounds.upperBin - activeBin) - 1) * 100,
  };
}

/** First problem with the range, or null when it is valid. */
export function rangeError(range: RangeInput, binStepBps: number): string | null {
  if (!Number.isFinite(range.minPct) || !Number.isFinite(range.maxPct))
    return 'Enter a min and max';
  if (range.minPct < RANGE_LIMITS.minPct) return `Min cannot be below ${RANGE_LIMITS.minPct}%`;
  if (range.maxPct > RANGE_LIMITS.maxPct) return `Max cannot be above +${RANGE_LIMITS.maxPct}%`;
  if (range.maxPct <= range.minPct) return 'Min must be below max';
  if (binCount(range, binStepBps) > RANGE_LIMITS.maxBins)
    return `Range is wider than ${RANGE_LIMITS.maxBins} bins`;
  return null;
}

/**
 * Granularity of range bounds in percent. Volatile pairs use whole percents; tight-bin stable pools
 * need hundredths, because a whole percent is already 100 bins at 1 bp and exceeds the 61-bin cap.
 */
export function rangeUnit(binStepBps: number): number {
  return binStepBps <= STABLE_POOL_MAX_BIN_STEP_BPS ? 0.01 : 1;
}

const toUnit = (value: number, unit: number, round: (n: number) => number) =>
  unit === 1 ? round(value) : Number((round(value / unit) * unit).toFixed(2));

/** Keep a strategy centered while fitting the PositionManager batch limit. */
export function fitRangeToBinLimit(range: RangeInput, binStepBps: number): RangeInput {
  const unit = rangeUnit(binStepBps);
  let minPct = toUnit(range.minPct, unit, Math.round);
  let maxPct = toUnit(range.maxPct, unit, Math.round);
  while (binCount({ minPct, maxPct }, binStepBps) > RANGE_LIMITS.maxBins) {
    if (Math.abs(minPct) >= Math.abs(maxPct)) minPct = toUnit(minPct + unit, unit, Math.round);
    else maxPct = toUnit(maxPct - unit, unit, Math.round);
  }
  return { minPct, maxPct };
}

export function applyPct(value: number, pct: number): number {
  return value * (1 + pct / 100);
}

/**
 * Normalizes a manually entered or chart-dragged bound to an integer percent.
 * The opposite handle remains fixed and the resulting range never exceeds
 * PositionManagerV2's 61-bin batch limit.
 */
export function snapRangeBound(
  range: RangeInput,
  bound: 'minPct' | 'maxPct',
  requestedPct: number,
  binStepBps: number,
): number {
  if (!Number.isFinite(requestedPct) || binStepBps <= 0) return range[bound];
  const unit = rangeUnit(binStepBps);
  let value = toUnit(
    Math.min(RANGE_LIMITS.maxPct, Math.max(RANGE_LIMITS.minPct, requestedPct)),
    unit,
    Math.round
  );
  if (bound === 'minPct') {
    value = Math.min(value, toUnit(range.maxPct, unit, Math.ceil) - unit);
    while (binCount({ minPct: value, maxPct: range.maxPct }, binStepBps) > RANGE_LIMITS.maxBins) {
      value = toUnit(value + unit, unit, Math.round);
    }
  } else {
    value = Math.max(value, toUnit(range.minPct, unit, Math.floor) + unit);
    while (binCount({ minPct: range.minPct, maxPct: value }, binStepBps) > RANGE_LIMITS.maxBins) {
      value = toUnit(value - unit, unit, Math.round);
    }
  }
  return toUnit(value, unit, Math.round);
}

/** Human-readable single-side quote, single-side token, or two-sided label. */
export function sideLabel(side: RangeSide, tokens: { base: string; quote: string }): string {
  if (side === 'quote') return `Single-side ${tokens.quote}`;
  if (side === 'base') return `Single-side ${tokens.base}`;
  return 'Two-sided';
}

/** Where the current price sits across the range, 0 (min) to 1 (max), clamped. */
export function pricePosition({ minPct, maxPct }: RangeInput): number {
  if (maxPct <= minPct) return 0;
  const lower = Math.log(1 + minPct / 100);
  const upper = Math.log(1 + maxPct / 100);
  return Math.min(1, Math.max(0, -lower / (upper - lower)));
}
