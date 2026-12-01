import assert from 'node:assert/strict';
import test from 'node:test';

import { depegExposure, feeTvlLabel } from './stable';

test('fee/TVL is a historical percent and hides unusable inputs', () => {
  assert.equal(feeTvlLabel('1.2', '1000'), '0.120%');
  assert.equal(feeTvlLabel('0.01', '10000'), '0.0001%');
  assert.equal(feeTvlLabel('5', '100'), '5.00%');
  assert.equal(feeTvlLabel(null, '100'), null);
  assert.equal(feeTvlLabel('1', '0'), null);
  assert.equal(feeTvlLabel('-1', '100'), null);
});

test('depeg exposure names the base below the range and the quote above it', () => {
  const callout = { pool: { base: 'USDe', quote: 'USDT0' } } as Parameters<typeof depegExposure>[0];
  assert.deepEqual(depegExposure(callout), { below: 'USDe', above: 'USDT0' });
});
