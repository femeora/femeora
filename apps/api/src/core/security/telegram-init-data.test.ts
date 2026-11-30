import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';

import { TelegramInitDataError, verifyTelegramInitData } from './telegram-init-data.js';

const BOT_TOKEN = '123456:test-token';
const NOW = new Date('2026-11-30T08:00:00.000Z');

function signedInitData(values: Record<string, string>, botToken = BOT_TOKEN) {
  const params = new URLSearchParams(values);
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', createHmac('sha256', secretKey).update(dataCheckString).digest('hex'));
  return params.toString();
}

test('accepts authentic Telegram initData and returns normalized identity', () => {
  const initData = signedInitData({
    auth_date: String(Math.floor(NOW.getTime() / 1_000) - 30),
    query_id: 'query-1',
    user: JSON.stringify({
      id: 77112233,
      first_name: 'Aldi',
      username: 'aldi',
      language_code: 'id',
    }),
  });

  const result = verifyTelegramInitData({ initData, botToken: BOT_TOKEN, now: NOW });
  assert.equal(result.queryId, 'query-1');
  assert.deepEqual(result.user, {
    id: '77112233',
    firstName: 'Aldi',
    lastName: null,
    username: 'aldi',
    languageCode: 'id',
  });
});

test('rejects modified initData', () => {
  const initData = signedInitData({
    auth_date: String(Math.floor(NOW.getTime() / 1_000)),
    user: JSON.stringify({ id: 1, first_name: 'Aldi' }),
  }).replace('Aldi', 'Mallory');

  assert.throws(
    () => verifyTelegramInitData({ initData, botToken: BOT_TOKEN, now: NOW }),
    (error: unknown) => error instanceof TelegramInitDataError && error.code === 'INIT_DATA_HASH_INVALID',
  );
});

test('rejects initData older than one hour', () => {
  const initData = signedInitData({
    auth_date: String(Math.floor(NOW.getTime() / 1_000) - 3_601),
    user: JSON.stringify({ id: 1, first_name: 'Aldi' }),
  });

  assert.throws(
    () => verifyTelegramInitData({ initData, botToken: BOT_TOKEN, now: NOW }),
    (error: unknown) => error instanceof TelegramInitDataError && error.code === 'INIT_DATA_EXPIRED',
  );
});
