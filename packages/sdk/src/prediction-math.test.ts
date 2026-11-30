import assert from 'node:assert/strict';
import test from 'node:test';

import {
  collateralForOutcome,
  outcomeForCollateral,
  predictionBinCount,
  predictionBinFromPrice,
  predictionFeeAmount,
  predictionLiquidityValue,
  predictionPriceFromBin,
  predictionTimeFeeBps,
  predictionTotalFeeBps,
  PREDICTION_PRICE_SCALE,
} from './prediction-math.js';

const MASK_64 = (1n << 64n) - 1n;
const LCG_MULTIPLIER = 6_364_136_223_846_793_005n;
const LCG_INCREMENT = 1_442_695_040_888_963_407n;

function next(state: bigint): bigint {
  return (state * LCG_MULTIPLIER + LCG_INCREMENT) & MASK_64;
}

test('matches LinearBinMath golden vectors', () => {
  assert.equal(predictionBinCount(10n ** 16n), 100n);
  assert.equal(predictionPriceFromBin(55n, 10n ** 16n), 55n * 10n ** 16n);
  assert.equal(predictionBinFromPrice(555n * 10n ** 15n, 10n ** 16n), 55n);
  assert.equal(outcomeForCollateral(1_000_000n, 25n * 10n ** 16n), 4_000_000n);
  assert.equal(collateralForOutcome(4_000_001n, 25n * 10n ** 16n), 1_000_001n);
  assert.equal(predictionLiquidityValue(4_000_000n, 1_000_000n, 25n * 10n ** 16n), 2_000_000n);
});

test('matches quadratic time fee and cap boundaries', () => {
  const window = 72n * 60n * 60n;
  assert.equal(predictionTimeFeeBps(window, window, 300n), 0n);
  assert.equal(predictionTimeFeeBps(window / 2n, window, 300n), 75n);
  assert.equal(predictionTimeFeeBps(0n, window, 300n), 300n);
  assert.equal(predictionTotalFeeBps(50n, 300n, 800n), 1_000n);
  assert.equal(predictionFeeAmount(1n, 50n), 1n);
});

test('matches Solidity across 1,000 deterministic states', () => {
  const ticks = [10n ** 16n, 5n * 10n ** 15n, 10n ** 15n] as const;
  let state = 0x46454d454f5241n;
  for (let index = 0; index < 1_000; index += 1) {
    state = next(state);
    const tick = ticks[Number(state % BigInt(ticks.length))]!;
    const count = PREDICTION_PRICE_SCALE / tick;
    state = next(state);
    const binId = 1n + state % (count - 1n);
    state = next(state);
    const amount = 1n + state % 10n ** 24n;
    const price = binId * tick;

    assert.equal(predictionPriceFromBin(binId, tick), price);
    assert.equal(predictionBinFromPrice(price, tick), binId);
    assert.equal(outcomeForCollateral(amount, price), (amount * PREDICTION_PRICE_SCALE) / price);
    assert.equal(
      collateralForOutcome(amount, price),
      (amount * price + PREDICTION_PRICE_SCALE - 1n) / PREDICTION_PRICE_SCALE,
    );
  }
});

test('rejects edge bins, invalid prices, ticks, and fees', () => {
  assert.throws(() => predictionPriceFromBin(0n, 10n ** 16n), RangeError);
  assert.throws(() => predictionPriceFromBin(100n, 10n ** 16n), RangeError);
  assert.throws(() => predictionBinCount(3n), RangeError);
  assert.throws(() => outcomeForCollateral(1n, 0n), RangeError);
  assert.throws(() => predictionTotalFeeBps(1_001n, 0n, 0n), RangeError);
});
