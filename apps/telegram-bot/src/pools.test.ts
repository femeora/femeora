import assert from 'node:assert/strict';
import test from 'node:test';

import { createPoolsClient, escapeHtml, formatCompact, formatFeeTvl, formatPoolCard, type ScreenerRow } from './pools.js';

const row: ScreenerRow = {
  address: '0x1111111111111111111111111111111111111111',
  type: 'DLMM',
  pair: 'A<B/USDC',
  tvlQuote: '1250000',
  fee24hQuote: '320.5',
  feeTvl24h: '0.00025640',
  volume24hQuote: '48000',
  callouts24h: 3,
  volatilityBins24h: 12,
  binStep: 25,
  ageHours: 30,
  crowding: 'unavailable',
};

test('formats compact numbers and fee/tvl ratios', () => {
  assert.equal(formatCompact('1250000'), '1.25M');
  assert.equal(formatCompact(null), 'n/a');
  assert.equal(formatFeeTvl('0.0256'), '2.56%');
  assert.equal(formatFeeTvl(null), 'n/a');
});

test('pool card escapes HTML, never says APY as a metric, hides unavailable crowding', () => {
  const card = formatPoolCard(row);
  assert.ok(card.includes(escapeHtml('A<B/USDC')));
  assert.ok(!card.includes('<B'));
  assert.ok(card.includes('not APY'));
  assert.ok(!card.includes('crowding'));
});

test('screener client builds the query and rejects bad responses', async () => {
  let requested = '';
  const ok = createPoolsClient({
    apiBaseUrl: 'https://api.example.test',
    fetchImpl: (async (url: URL) => {
      requested = url.toString();
      return new Response(JSON.stringify({ data: [row], nextCursor: '5' }));
    }) as unknown as typeof fetch,
  });
  const page = await ok({ preset: 'hot_fees', limit: '5', cursor: '0' });
  assert.equal(page.nextCursor, '5');
  assert.equal(new URL(requested).pathname, '/v1/pools/screener');
  assert.equal(new URL(requested).searchParams.get('preset'), 'hot_fees');

  const bad = createPoolsClient({
    apiBaseUrl: 'https://api.example.test',
    fetchImpl: (async () => new Response('{}')) as unknown as typeof fetch,
  });
  await assert.rejects(bad({}), /SCREENER_BAD_RESPONSE/);
});

test('screener client targets the chain-prefixed route for non-default chains', async () => {
  const requested: string[] = [];
  const client = createPoolsClient({
    apiBaseUrl: 'https://api.example.test',
    fetchImpl: (async (url: URL) => {
      requested.push(new URL(url).pathname);
      return new Response(JSON.stringify({ data: [], nextCursor: null }));
    }) as unknown as typeof fetch,
  });
  await client({ preset: 'tightest_peg' }, 'plasma');
  await client({ preset: 'hot_fees' });
  assert.deepEqual(requested, ['/plasma/v1/pools/screener', '/v1/pools/screener']);
});

test('peg chip names the discounted asset and stays empty outside stable pools', async () => {
  const { pegChip } = await import('./pools.js');
  assert.equal(pegChip({ pegDeviationBps: null, discountedAsset: null }), '');
  assert.equal(pegChip({}), '');
  assert.equal(pegChip({ pegDeviationBps: 0, discountedAsset: 'USDe' }), ' · at peg');
  assert.equal(pegChip({ pegDeviationBps: 12, discountedAsset: 'US<De' }), ' · peg 12 bps off · US&lt;De discounted');
});
