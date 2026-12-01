import assert from 'node:assert/strict';
import test from 'node:test';

import { describeChainHealth } from './chain-health.js';

const row = (overrides: Partial<Parameters<typeof describeChainHealth>[0] & object> = {}) => ({
  status: 'healthy',
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  latestBlock: 10n,
  safeBlock: 8n,
  lastIndexedBlock: 8n,
  lagBlocks: 0n,
  lastSuccessAt: new Date('2026-12-01T00:00:00Z'),
  ...overrides,
});
const now = new Date('2026-12-01T00:01:00Z').getTime();

test('a fresh healthy heartbeat is ok', () => {
  const health = describeChainHealth(row(), now);
  assert.equal(health.status, 'ok');
  assert.equal(health.indexer?.fresh, true);
  assert.equal(health.indexer?.lagBlocks, '0');
});

test('a stale heartbeat, an unhealthy status or a missing row is degraded', () => {
  assert.equal(describeChainHealth(row(), now + 10 * 60_000).status, 'degraded');
  assert.equal(describeChainHealth(row({ status: 'failing' }), now).status, 'degraded');
  assert.deepEqual(describeChainHealth(null, now), { status: 'degraded', indexer: null });
});
