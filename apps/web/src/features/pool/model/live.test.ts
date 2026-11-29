import assert from 'node:assert/strict';
import test from 'node:test';

import type { ApiPoolDetail, ApiPoolStats } from '@/lib/api/types';

import { activeBinPrice, apiPoolToPool } from './live';

const pool: ApiPoolDetail = {
  id: '0f4a21af-2ac6-4745-ade1-c8a2f1d1b041',
  chainId: 4_663,
  address: '0xbc826ccb7e644e017c1d21478b4e55d49d2b2dad',
  type: 'DLMM',
  tokenX: '0x0bd7d308f8e1639fab988df18a8011f41eacad73',
  tokenY: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',
  tokenXDecimals: 18,
  tokenYDecimals: 6,
  tokenXAsset: null,
  tokenYAsset: null,
  quoteToken: '0x5fc5360d0400a0fd4f2af552add042d716f1d168',
  binStep: 100,
  baseFeePips: 3_000,
  reserveCapX: '2000000000000000000',
  reserveCapY: '5000000000',
  reserveX: '0',
  reserveY: '0',
  reserveUpdatedBlock: '122025318',
  initialActiveBin: 746,
  activeBin: 746,
  baseIsTokenX: true,
  createdBlock: '121919485',
  counts: { positions: 0, swaps: 0, callouts: 0 },
};

test('uses the canonical active-bin price before the first candle', () => {
  const price = activeBinPrice(pool);
  assert.ok(price > 1_600 && price < 1_800);
  assert.equal(apiPoolToPool(pool, undefined).priceUsd, price);
});

test('prefers a positive indexed candle over the bootstrap price', () => {
  const mapped = apiPoolToPool(pool, {
    timestamp: '2026-11-24T00:00:00.000Z',
    open: '1700', high: '1710', low: '1690', close: '1705',
    volumeX: '0', volumeY: '0', volumeQuote: '0', swapCount: 1,
  });
  assert.equal(mapped.priceUsd, 1705);
});

test('orients a token-Y base pool as WETH / USDG', () => {
  const reversed = apiPoolToPool({
    ...pool,
    chainId: 46_630,
    tokenX: pool.tokenY,
    tokenY: pool.tokenX,
    tokenXDecimals: 6,
    tokenYDecimals: 18,
    quoteToken: pool.tokenY,
    baseIsTokenX: false,
  }, undefined);
  assert.equal(reversed.base, 'WETH');
  assert.equal(reversed.quote, 'USDG');
  assert.equal(reversed.baseAddress, pool.tokenX);
  assert.equal(reversed.quoteAddress, pool.tokenY);
});

test('uses verified catalog identity instead of the generic token fallback', () => {
  const mapped = apiPoolToPool({
    ...pool,
    tokenY: '0xe8ffd7e24187f72afb08d75b1bb13088a989a791',
    tokenYDecimals: 18,
    tokenYAsset: {
      address: '0xe8ffd7e24187f72afb08d75b1bb13088a989a791',
      symbol: 'DELTA',
      name: 'Delta',
      decimals: 18,
      totalSupplyRaw: '1000000000000000000000000000',
      logoUrl: 'https://cdn.dexscreener.com/delta.png',
    },
    quoteToken: pool.tokenX,
    baseIsTokenX: false,
  }, undefined);
  assert.equal(mapped.base, 'DELTA');
  assert.equal(mapped.baseName, 'Delta');
  assert.equal(mapped.baseLogoUrl, 'https://cdn.dexscreener.com/delta.png');
  assert.equal(mapped.quote, 'WETH');
});

test('uses cached token supply for USD-quoted market cap', () => {
  const mapped = apiPoolToPool({
    ...pool,
    tokenXAsset: {
      address: pool.tokenX,
      symbol: 'FEM',
      name: 'Femeora',
      decimals: 18,
      totalSupplyRaw: '800000000000000000000000000',
      logoUrl: null,
    },
    tokenYAsset: {
      address: pool.tokenY,
      symbol: 'USDG',
      name: 'Global Dollar',
      decimals: 6,
      totalSupplyRaw: '1000000000000',
      logoUrl: null,
    },
  }, {
    timestamp: '2026-11-29T00:00:00.000Z',
    open: '0.01', high: '0.01', low: '0.01', close: '0.01',
    volumeX: '0', volumeY: '0', volumeQuote: '0', swapCount: 1,
  });
  assert.equal(mapped.marketCapAvailable, true);
  assert.equal(mapped.supply, 800_000_000);
});

test('maps canonical windowed stats into pool header metrics', () => {
  const stats: ApiPoolStats = {
    swapCount: 2,
    openPositions: 0,
    amountIn: '1',
    amountOut: '1',
    totalFee: '1',
    protocolFee: '0',
    reserveX: '1',
    reserveY: '1',
    reserveUpdatedBlock: '1',
    reserveUtilizationBps: 0,
    reserveCapStatus: 'normal',
    change24hPct: '-4.71957457',
    tvlQuote: '0.019648',
    volume24hQuote: '0.0401',
    fee24hQuote: '0.00012',
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
  };
  const mapped = apiPoolToPool(pool, undefined, stats);
  assert.equal(mapped.change24hPct, -4.71957457);
  assert.equal(mapped.tvlUsd, 0.019648);
  assert.equal(mapped.volume24hUsd, 0.0401);
  assert.equal(mapped.fee24hUsd, 0.00012);
  assert.equal(mapped.age, '1h');
});
