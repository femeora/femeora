import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveDatasourceUrl } from './index.js';

const url = 'postgresql://user:pw@host.example:5432/postgres';

test('the pool size is added only when requested and valid', () => {
  assert.equal(resolveDatasourceUrl(url, undefined), undefined);
  assert.equal(resolveDatasourceUrl(url, ''), undefined);
  assert.equal(resolveDatasourceUrl(url, '0'), undefined);
  assert.equal(resolveDatasourceUrl(url, 'abc'), undefined);
  assert.equal(new URL(resolveDatasourceUrl(url, '3')!).searchParams.get('connection_limit'), '3');
});

test('an explicit connection_limit in the URL always wins', () => {
  assert.equal(resolveDatasourceUrl(`${url}?connection_limit=9`, '3'), undefined);
});
