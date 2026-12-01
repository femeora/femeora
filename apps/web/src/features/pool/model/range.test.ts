import assert from 'node:assert/strict';
import test from 'node:test';

import { binCount, DEFAULT_POSITION_PRESET_ID, fitRangeToBinLimit, PRESETS, rangeBinBounds, snapRangeBound, STABLE_PRESETS } from './range';

test('defaults to a two-sided range around the active price', () => {
  const preset = PRESETS.find(item => item.id === DEFAULT_POSITION_PRESET_ID);
  assert.equal(preset?.id, 'fee-farm');
  assert.ok((preset?.minPct ?? 0) < 0);
  assert.ok((preset?.maxPct ?? 0) > 0);
});

test('keeps strategy presets on their intended side of the active price', () => {
  assert.deepEqual(PRESETS.map(({ id, minPct, maxPct }) => ({ id, minPct, maxPct })), [
    { id: 'buy-the-dip', minPct: -20, maxPct: -1 },
    { id: 'sell-into-strength', minPct: 1, maxPct: 20 },
    { id: 'fee-farm', minPct: -20, maxPct: 20 },
  ]);
});

test('fits presets to a narrow bin step without losing the active price', () => {
  const fitted = fitRangeToBinLimit({ minPct: -20, maxPct: 20 }, 25);
  assert.deepEqual(fitted, { minPct: -7, maxPct: 8 });
  assert.ok(binCount(fitted, 25) <= 61);
});

test('normalizes chart bounds to whole percentages', () => {
  const range = { minPct: -35, maxPct: -1 };
  const snapped = snapRangeBound(range, 'minPct', -12.4, 100);
  assert.equal(snapped, -12);
  assert.equal(Number.isInteger(snapped), true);
});

test('keeps a dragged range within the 61-bin contract limit', () => {
  const original = { minPct: -1, maxPct: 1 };
  const maxPct = snapRangeBound(original, 'maxPct', 900, 100);
  const adjusted = { ...original, maxPct };
  assert.ok(binCount(adjusted, 100) <= 61);
});

test('does not allow either handle to cross the opposite handle', () => {
  const range = { minPct: -10, maxPct: 10 };
  assert.ok(snapRangeBound(range, 'minPct', 50, 100) < range.maxPct);
  assert.ok(snapRangeBound(range, 'maxPct', -50, 100) > range.minPct);
});

test('converts the visible percentage range to exact inclusive contract bins', () => {
  const bounds = rangeBinBounds(746, { minPct: -7, maxPct: 8 }, 25);
  assert.deepEqual(bounds, { lowerBin: 717, upperBin: 776 });
  assert.equal(bounds.upperBin - bounds.lowerBin + 1, binCount({ minPct: -7, maxPct: 8 }, 25));
});

test('stable presets stay within the bin cap once fitted to a 1 bp pool', () => {
  for (const preset of STABLE_PRESETS) {
    const fitted = fitRangeToBinLimit(preset, 1);
    assert.ok(binCount(fitted, 1) <= 61, `${preset.id} exceeds the 61-bin cap`);
    assert.ok(binCount(fitted, 1) > 0, `${preset.id} fits no bins`);
  }
});
