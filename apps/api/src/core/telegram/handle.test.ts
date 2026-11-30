import assert from 'node:assert/strict';
import test from 'node:test';

import { pickTelegramHandle } from './handle.js';

test('uses the Telegram username when free', async () => {
  assert.equal(await pickTelegramHandle('alice_dev', async () => false), 'alice_dev');
});

test('suffixes when the username is taken', async () => {
  assert.equal(await pickTelegramHandle('alice_dev', async h => h === 'alice_dev'), 'alice_dev_tg');
});

test('never exposes a numeric id and falls back to a random token', async () => {
  assert.match(await pickTelegramHandle(null, async () => false), /^tg_[0-9a-f]{8}$/);
  assert.match(await pickTelegramHandle('a b', async () => false), /^tg_[0-9a-f]{8}$/);
});
