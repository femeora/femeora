import assert from 'node:assert/strict';
import test from 'node:test';

import type { Prisma } from '@fomeora/database';

import { resolveMigrationIntent } from './intent-linking.js';

const now = new Date('2026-11-29T00:00:00.000Z');

function transaction(walletUserId: string | null) {
  return {
    calloutIntent: {
      findFirst: async () => ({ id: 'intent', userId: 'user-1', sourceCalloutId: 'callout-1' }),
    },
    wallet: { findUnique: async () => walletUserId === null ? null : { userId: walletUserId } },
    callout: { findFirst: async () => ({ id: 'callout-1', userId: 'user-1' }) },
  } as unknown as Prisma.TransactionClient;
}

const input = {
  chainId: 4_663,
  poolId: 'pool-1',
  tag: `0x${'1'.repeat(64)}`,
  owner: '0x0000000000000000000000000000000000000001',
  eventTimestamp: now,
};

test('links a migration intent only to the wallet owner from the same user', async () => {
  const result = await resolveMigrationIntent(transaction('user-1'), input);
  assert.equal(result?.sourceCallout.id, 'callout-1');
});

test('rejects a migration intent submitted by a wallet linked to another user', async () => {
  assert.equal(await resolveMigrationIntent(transaction('user-2'), input), null);
});
