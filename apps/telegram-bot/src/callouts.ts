import type { Bot, Context } from 'grammy';

import { buildCalloutCard, createCalloutClient, parseCalloutId } from './callout-card.js';

export function registerCalloutCommands(bot: Bot, input: { webBaseUrl: string; apiBaseUrl: string }) {
  const client = createCalloutClient({ apiBaseUrl: input.apiBaseUrl });
  const failure = 'Callouts are temporarily unavailable. Please try again in a moment.';

  async function sendCard(context: Context, id: string) {
    const callout = await client.get(id);
    if (!callout) return false;
    const card = buildCalloutCard(callout, input.webBaseUrl);
    await context.replyWithPhoto(card.photo, { caption: card.caption, parse_mode: 'HTML', reply_markup: card.keyboard });
    return true;
  }

  bot.command('tail', async context => {
    if (context.chat.type !== 'private') {
      await context.reply('Open a private chat with me to tail a callout. Tail buttons only work there for now.');
      return;
    }
    const id = parseCalloutId(context.match);
    if (!id) {
      await context.reply('Usage: /tail <callout id or femeora link>');
      return;
    }
    try {
      if (!(await sendCard(context, id))) await context.reply('That callout was not found or is no longer visible.');
    } catch {
      await context.reply(failure);
    }
  });

  bot.command('feed', async context => {
    if (context.chat.type !== 'private') {
      await context.reply('Open a private chat with me to browse the feed.');
      return;
    }
    try {
      const callouts = await client.list(context.match.trim().toLowerCase() === 'best' ? 'best' : 'callouts', 3);
      if (callouts.length === 0) {
        await context.reply('No callouts yet.');
        return;
      }
      for (const callout of callouts) {
        const card = buildCalloutCard(callout, input.webBaseUrl);
        await context.replyWithPhoto(card.photo, { caption: card.caption, parse_mode: 'HTML', reply_markup: card.keyboard });
      }
    } catch {
      await context.reply(failure);
    }
  });
}
