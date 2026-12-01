import assert from 'node:assert/strict';
import test from 'node:test';

import { pegDeviation } from './peg.js';

const base = { type: 'DLMM' as const, binStep: 1 };

test('a pool at the peg bin has no deviation', () => {
  assert.deepEqual(pegDeviation({ ...base, activeBin: 0 }), { bps: 0, discounted: 'Y' });
});

test('bins below and above the peg report their distance and the discounted side', () => {
  assert.deepEqual(pegDeviation({ ...base, activeBin: -10 }), { bps: 10, discounted: 'X' });
  assert.deepEqual(pegDeviation({ ...base, activeBin: 25 }), { bps: 25, discounted: 'Y' });
});

test('volatile, DAMM and uninitialised pools are not peg candidates', () => {
  assert.equal(pegDeviation({ type: 'DLMM', binStep: 25, activeBin: -10 }), null);
  assert.equal(pegDeviation({ type: 'DAMM', binStep: 1, activeBin: -10 }), null);
  assert.equal(pegDeviation({ ...base, activeBin: null }), null);
});
