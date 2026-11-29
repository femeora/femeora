import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyFundingSelfTail, type FundingEvidence } from './self-tail-detection.js';

const caller = '0x1111111111111111111111111111111111111111';
const tailer = '0x2222222222222222222222222222222222222222';
const shared = '0x3333333333333333333333333333333333333333';

function funding(wallet: string, funder: string, day: number): FundingEvidence {
  return {
    wallet,
    funder,
    kind: 'native',
    token: null,
    transactionHash: `0x${'ab'.repeat(32)}`,
    blockNumber: BigInt(day),
    fundedAt: new Date(Date.UTC(2026, 0, day)),
  };
}

test('flags direct caller funding of the tailer', () => {
  assert.equal(
    classifyFundingSelfTail({
      callerWallet: caller,
      tailerWallet: tailer,
      callerFunding: null,
      tailerFunding: funding(tailer, caller, 1),
    }),
    'caller_funded_tailer'
  );
});

test('flags direct tailer funding of the caller', () => {
  assert.equal(
    classifyFundingSelfTail({
      callerWallet: caller,
      tailerWallet: tailer,
      callerFunding: funding(caller, tailer, 1),
      tailerFunding: null,
    }),
    'tailer_funded_caller'
  );
});

test('flags a shared funder only inside the seven-day window', () => {
  assert.equal(
    classifyFundingSelfTail({
      callerWallet: caller,
      tailerWallet: tailer,
      callerFunding: funding(caller, shared, 1),
      tailerFunding: funding(tailer, shared, 8),
    }),
    'shared_recent_funder'
  );
  assert.equal(
    classifyFundingSelfTail({
      callerWallet: caller,
      tailerWallet: tailer,
      callerFunding: funding(caller, shared, 1),
      tailerFunding: funding(tailer, shared, 9),
    }),
    null
  );
});
