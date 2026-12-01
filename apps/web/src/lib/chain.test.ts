import assert from 'node:assert/strict';
import test from 'node:test';

import {
  chainApiPath,
  chainForApiPath,
  chainSlugFromParam,
  isGlobalApiPath,
  parseChainSlug,
  rememberCalloutChain,
} from './chain';

test('default chain keeps unprefixed API paths and other chains are prefixed', () => {
  assert.equal(chainApiPath('/v1/pools', 'robinhood'), '/v1/pools');
  assert.equal(chainApiPath('/v1/pools', 'plasma'), '/plasma/v1/pools');
});

test('account and auth routes are never chain-prefixed', () => {
  for (const path of ['/v1/me', '/v1/auth/wallet/verify', '/v1/telegram/auth']) {
    assert.equal(isGlobalApiPath(path), true);
    assert.equal(chainApiPath(path, 'plasma'), path);
  }
});

test('chain params accept slugs and numeric ids and reject unknown values', () => {
  assert.equal(chainSlugFromParam('plasma'), 'plasma');
  assert.equal(chainSlugFromParam('9745'), 'plasma');
  assert.equal(chainSlugFromParam('4663'), 'robinhood');
  assert.equal(chainSlugFromParam('1'), null);
  assert.equal(parseChainSlug('nope'), 'robinhood');
});

test('callout paths follow the chain the callout was loaded from', () => {
  const id = '3f2b8c1e-5d4a-4b7e-9a10-2c6d8e9f0a11';
  assert.equal(chainForApiPath(`/v1/callouts/${id}/like`), null);
  rememberCalloutChain(id, 'plasma');
  assert.equal(chainForApiPath(`/v1/callouts/${id}/like`), 'plasma');
  assert.equal(chainForApiPath(`/v1/callouts/${id.toUpperCase()}`), 'plasma');
  assert.equal(chainForApiPath('/v1/pools/0x1/stats'), null);
});
