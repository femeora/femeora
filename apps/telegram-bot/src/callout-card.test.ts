import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCalloutCard, createCalloutClient, parseCalloutId, type CardCallout } from './callout-card.js';

const callout: CardCallout = {
  id: '3f2b8c1e-5d4a-4b7e-9a10-2c6d8e9f0a11',
  caption: 'LP <b>here</b> & now',
  user: { handle: 'caller', xVerified: true },
  pool: { address: '0x1111111111111111111111111111111111111111', type: 'DLMM' },
  stats: { tails: 4 },
  antiShill: { isFreshWallet: true, quickExit: true, quickExitMinutes: 12, selfTailDetected: true },
};

test('parses callout ids from raw ids and femeora links', () => {
  assert.equal(parseCalloutId(callout.id), callout.id);
  assert.equal(parseCalloutId(`https://femeora.tech/c/${callout.id.toUpperCase()}?x=1`), callout.id);
  assert.equal(parseCalloutId('not an id'), null);
});

test('card escapes caller text, shows honest badges and only femeora/x buttons', () => {
  const card = buildCalloutCard(callout, 'https://femeora.tech');
  assert.ok(card.caption.includes('&lt;b&gt;here&lt;/b&gt; &amp; now'));
  assert.ok(card.caption.includes('fresh wallet') && card.caption.includes('exited 12m after call') && card.caption.includes('self-tail'));
  assert.ok(card.caption.includes('Tails: 4'));
  assert.equal(card.photo, `https://femeora.tech/c/${callout.id}/opengraph-image`);
  const urls = card.keyboard.inline_keyboard.flat().map(button => ('url' in button ? button.url : 'web_app' in button ? button.web_app.url : ''));
  for (const url of urls) assert.ok(/^https:\/\/(femeora\.tech|x\.com)\//.test(url), url);
  assert.ok(urls.some(url => url.includes(`tail=${callout.id}`)));
});

test('callout client targets the chain-prefixed API for non-default chains', async () => {
  const requested: string[] = [];
  const fetchImpl = (async (url: URL) => {
    requested.push(new URL(url).pathname);
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  await createCalloutClient({ apiBaseUrl: 'https://api.example.test', chain: 'plasma', fetchImpl }).get('00000000-0000-0000-0000-000000000000');
  await createCalloutClient({ apiBaseUrl: 'https://api.example.test', fetchImpl }).get('00000000-0000-0000-0000-000000000000');
  assert.deepEqual(requested, [
    '/plasma/v1/callouts/00000000-0000-0000-0000-000000000000',
    '/v1/callouts/00000000-0000-0000-0000-000000000000',
  ]);
});

test('the Tail button carries the chain only for non-default chains', () => {
  const urls = (chain?: 'plasma') => {
    const card = chain ? buildCalloutCard(callout, 'https://app.example.test', chain) : buildCalloutCard(callout, 'https://app.example.test');
    const button = card.keyboard.inline_keyboard[0]?.[0] as { web_app?: { url: string } } | undefined;
    return button?.web_app?.url ?? '';
  };
  assert.ok(!urls().includes('chain='));
  assert.ok(urls('plasma').includes('chain=plasma'));
});
