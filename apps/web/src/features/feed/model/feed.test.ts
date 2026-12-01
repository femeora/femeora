import assert from 'node:assert/strict';
import test from 'node:test';

import { mergeChainCallouts } from './feed';

const item = (id: string, createdAt: string) => ({ id, createdAt });

test('merges per-chain callouts newest first and ignores chains that have not loaded', () => {
  const merged = mergeChainCallouts([
    [item('a', '2026-12-01T10:00:00Z'), item('c', '2026-12-01T08:00:00Z')],
    undefined,
    [item('b', '2026-12-01T09:00:00Z')],
  ]);
  assert.deepEqual(merged.map(entry => entry.id), ['a', 'b', 'c']);
});

test('equal timestamps order by id and the limit applies after merging', () => {
  const merged = mergeChainCallouts(
    [[item('a', '2026-12-01T10:00:00Z')], [item('b', '2026-12-01T10:00:00Z')], [item('c', '2026-12-01T09:00:00Z')]],
    2
  );
  assert.deepEqual(merged.map(entry => entry.id), ['b', 'a']);
});
