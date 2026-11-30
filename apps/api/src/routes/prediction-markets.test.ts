import assert from 'node:assert/strict';
import test from 'node:test';

import {
  allocateExact,
  fillPredictionCandleGaps,
  predictionLiquidityMintsShares,
  predictionLiquidityValue,
  predictionReferenceToken,
  prevalidatedSafeSignatures,
} from './prediction-markets.js';

test('extracts a reference token from a GMGN market URL', () => {
  assert.equal(
    predictionReferenceToken('https://gmgn.ai/robinhood/token/0x6f6a3a9b30f783ef9f9f8651e49b797b8c2aa117'),
    '0x6f6a3a9b30f783ef9f9f8651e49b797b8c2aa117',
  );
  assert.equal(predictionReferenceToken('https://example.com/result'), null);
});

test('bootstraps prediction history and carries confirmed probability with zero volume', () => {
  const candles = fillPredictionCandleGaps([{
    time: '2026-11-30T10:00:00.000Z',
    open: 52,
    high: 52,
    low: 52,
    close: 52,
    volume: '0.01',
    trades: 1,
    synthetic: false,
    source: 'trade',
  }], '1h', new Date('2026-11-30T08:30:00.000Z'), 50, new Date('2026-11-30T12:15:00.000Z'));

  assert.equal(candles.length, 168);
  assert.deepEqual(candles.slice(-5).map(candle => [candle.time, candle.close, candle.volume, candle.source]), [
    ['2026-11-30T08:00:00.000Z', 50, '0', 'bootstrap'],
    ['2026-11-30T09:00:00.000Z', 50, '0', 'bootstrap'],
    ['2026-11-30T10:00:00.000Z', 52, '0.01', 'trade'],
    ['2026-11-30T11:00:00.000Z', 52, '0', 'carry'],
    ['2026-11-30T12:00:00.000Z', 52, '0', 'carry'],
  ]);
});

test('builds sorted Safe prevalidated signatures', () => {
  const high = '0xff00000000000000000000000000000000000001';
  const low = '0x0100000000000000000000000000000000000002';
  const signatures = prevalidatedSafeSignatures([high, low]);

  assert.equal((signatures.length - 2) / 2, 130);
  assert.equal(signatures.slice(2, 66), low.slice(2).toLowerCase().padStart(64, '0'));
  assert.equal(signatures.slice(66, 130), '0'.repeat(64));
  assert.equal(signatures.slice(130, 132), '01');
  assert.equal(signatures.slice(132, 196), high.slice(2).toLowerCase().padStart(64, '0'));
  assert.equal(signatures.slice(196, 260), '0'.repeat(64));
  assert.equal(signatures.slice(260, 262), '01');
});

test('allocates every liquidity unit across bins without rounding loss', () => {
  const allocations = Array.from({ length: 7 }, (_, index) => allocateExact(100n, 7, index));
  assert.deepEqual(allocations, [15n, 15n, 14n, 14n, 14n, 14n, 14n]);
  assert.equal(allocations.reduce((sum, amount) => sum + amount, 0n), 100n);
});

test('values prediction liquidity in collateral units', () => {
  assert.equal(predictionLiquidityValue(2_000n, 1_000n, 500_000_000_000_000_000n), 2_000n);
});

test('rejects an initial per-bin deposit at or below the contract minimum', () => {
  assert.equal(predictionLiquidityMintsShares({
    outcomeAmount: 1_818n,
    collateralAmount: 0n,
    outcomeReserve: 0n,
    collateralReserve: 0n,
    totalShares: 0n,
    priceX18: 510_000_000_000_000_000n,
  }), false);
  assert.equal(predictionLiquidityMintsShares({
    outcomeAmount: 2_000n,
    collateralAmount: 0n,
    outcomeReserve: 0n,
    collateralReserve: 0n,
    totalShares: 0n,
    priceX18: 510_000_000_000_000_000n,
  }), true);
});
