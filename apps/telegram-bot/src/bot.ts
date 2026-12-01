import type { ChainSlug } from '@fomeora/types';
import { Bot, InlineKeyboard } from 'grammy';

import { registerAlertCommands } from './alerts.js';
import { registerCalloutCommands } from './callouts.js';
import { registerPoolCommands } from './pools.js';

const PRIVATE_KEY = /(?:^|\s)(?:0x)?[a-fA-F0-9]{64}(?:$|\s)/;
const SEED_WORDS = /^[a-z]+(?:\s+[a-z]+){11}(?:(?:\s+[a-z]+){12})?$/i;

function miniAppKeyboard(baseUrl: string, path = '/tg/start') {
  return new InlineKeyboard().webApp('Open Femeora', new URL(path, baseUrl).toString());
}

/** Commands that already have their own Mini App screen open it directly; the rest start at account linking. */
const COMMAND_PATHS: Record<string, string> = {
  lp: '/tg/lp',
  positions: '/tg/positions',
  rebalance: '/tg/positions',
  callout: '/tg/positions',
};

function commandPath(command: string) {
  return COMMAND_PATHS[command] ?? `/tg/start?next=${encodeURIComponent(command)}`;
}

export function createFemeoraBot(input: {
  token: string;
  webBaseUrl: string;
  apiBaseUrl: string;
  chainId: number;
  chains?: readonly ChainSlug[];
}) {
  const bot = new Bot(input.token);

  bot.command('start', async context => {
    await context.reply(
      [
        'Femeora brings proof-backed LP callouts to Telegram.',
        '',
        'Connect your Femeora identity and verify a wallet. Every transaction stays non-custodial and must be approved in your own wallet.',
      ].join('\n'),
      { reply_markup: miniAppKeyboard(input.webBaseUrl) },
    );
  });

  registerPoolCommands(bot, input);
  registerAlertCommands(bot, input.webBaseUrl);
  registerCalloutCommands(bot, input);

  const commands: Record<string, string> = {
    lp: 'Open the LP range wizard.',
    positions: 'View and manage your positions.',
    rebalance: 'Review Smart Range proposals.',
    callout: 'Post one of your eligible positions as a callout.',
    rewards: 'Review unclaimed Tail rewards.',
    leaderboard: 'View caller and launchpad rankings.',
    burn: 'View FEM buyback and burn activity.',
    settings: 'Manage your Telegram connection and default wallet.',
    unlink: 'Remove the Telegram link from your Femeora account.',
  };

  for (const [command, description] of Object.entries(commands)) {
    bot.command(command, async context => {
      await context.reply(description, {
        reply_markup: miniAppKeyboard(input.webBaseUrl, commandPath(command)),
      });
    });
  }

  bot.command('help', async context => {
    await context.reply(
      [
        'Femeora Telegram commands',
        '',
        '/pools · pool screener (add "plasma" for Plasma pools)',
        '/lp · create a position',
        '/positions · manage positions',
        '/callout · post a callout',
        '/tail · tail a callout',
        '/feed · social feed',
        '/alerts · notification settings',
        '/rewards · Tail rewards',
        '',
        'Femeora will never ask for a seed phrase or private key.',
      ].join('\n'),
      { reply_markup: miniAppKeyboard(input.webBaseUrl) },
    );
  });

  bot.on('message:text', async context => {
    const text = context.message.text.trim();
    if (!PRIVATE_KEY.test(text) && !SEED_WORDS.test(text)) return;
    await context.deleteMessage().catch(() => undefined);
    await context.reply(
      'For your safety, that message was removed because it looked like wallet secret material. Never share a seed phrase or private key with Femeora or anyone else.',
    );
  });

  bot.catch(error => {
    console.error('Telegram update failed', { updateId: error.ctx.update.update_id });
  });

  return bot;
}
