import assert from 'node:assert/strict';
import test from 'node:test';

import { bpsSpan } from './format';

test('stable ranges read in basis points from the peg', () => {
  assert.equal(bpsSpan(-0.1, 0.1), '±10 bps');
  assert.deepEqual(bpsSpan(-0.3, 0.1), ['-30 bps', '+10 bps']);
  assert.deepEqual(bpsSpan(-0.5, -0.1), ['-50 bps', '-10 bps']);
});
