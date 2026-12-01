import { createServer } from 'node:http';

import type { TelegramBotEnvironment } from '@fomeora/env';
import { CHAINS, PLASMA_CHAIN_ID } from '@fomeora/types';
import { webhookCallback } from 'grammy';

import { createFemeoraBot } from './bot.js';
import { startNotifier } from './notifier.js';

export function startTelegramBotServer(environment: TelegramBotEnvironment) {
  const bot = createFemeoraBot({
    token: environment.TELEGRAM_BOT_TOKEN,
    webBaseUrl: environment.WEB_BASE_URL,
    apiBaseUrl: environment.API_BASE_URL,
    chainId: environment.CHAIN_ID,
    chains: environment.PLASMA_ENABLED === 'true' ? ['robinhood', 'plasma'] : ['robinhood'],
  });
  const base = { api: bot.api, apiBaseUrl: environment.API_BASE_URL, webBaseUrl: environment.WEB_BASE_URL };
  const stopNotifier = startNotifier([
    { ...base, chainId: environment.CHAIN_ID, explorerUrl: environment.EXPLORER_URL },
    // Plasma alerts run beside the home chain's, with their own cursors and chain-prefixed API calls.
    ...(environment.PLASMA_ENABLED === 'true' && environment.CHAIN_ID !== PLASMA_CHAIN_ID
      ? [{ ...base, chainId: PLASMA_CHAIN_ID, chain: 'plasma' as const, explorerUrl: CHAINS.plasma.explorerUrl }]
      : []),
  ]);
  const handleUpdate = webhookCallback(bot, 'http', {
    secretToken: environment.TELEGRAM_WEBHOOK_SECRET,
    timeoutMilliseconds: 9_000,
  });

  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (request.method === 'GET' && path === '/health') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    if (request.method === 'POST' && path === '/telegram/webhook') {
      void handleUpdate(request, response);
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });

  server.listen(environment.PORT, '0.0.0.0', () => {
    console.log(`Femeora Telegram bot listening on port ${environment.PORT}`);
  });
  server.on('close', stopNotifier);
  return server;
}
