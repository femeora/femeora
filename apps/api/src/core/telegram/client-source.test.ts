import assert from 'node:assert/strict';
import test from 'node:test';

import type { FastifyRequest } from 'fastify';

import { resolveClientSource } from './client-source.js';

const request = (headers: Record<string, string>) => ({ headers }) as unknown as FastifyRequest;

test('requests without Telegram initData are attributed to web', async () => {
  assert.deepEqual(await resolveClientSource(request({}), 'user', 'token'), { source: 'web', tgChatId: null });
});

test('forged or malformed initData is attributed to web', async () => {
  const forged = await resolveClientSource(request({ 'x-telegram-init-data': 'user=%7B%22id%22%3A1%7D&auth_date=1&hash=00' }), 'user', 'token');
  assert.deepEqual(forged, { source: 'web', tgChatId: null });
});

test('initData is ignored when the bot token is not configured', async () => {
  assert.deepEqual(await resolveClientSource(request({ 'x-telegram-init-data': 'x' }), 'user', undefined), { source: 'web', tgChatId: null });
});
