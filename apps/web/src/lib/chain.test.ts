import assert from 'node:assert/strict';
import test from 'node:test';

import { chainApiPath, chainSlugFromParam, isGlobalApiPath, parseChainSlug } from './chain';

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
