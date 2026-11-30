import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCalloutCard, parseCalloutId, type CardCallout } from './callout-card.js';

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
