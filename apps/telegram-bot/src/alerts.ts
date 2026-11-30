import { prisma } from '@fomeora/database';
import {
  resolveAlertPreferences,
  TELEGRAM_ALERT_KINDS,
  TELEGRAM_ALERT_LABELS,
  type TelegramAlertKind,
} from '@fomeora/types';
import { type Bot, InlineKeyboard } from 'grammy';

export async function linkedUserId(tgUserId: number): Promise<string | null> {
  const account = await prisma.telegramAccount.findUnique({
    where: { tgUserId: BigInt(tgUserId) },
    select: { userId: true },
  });
  return account?.userId ?? null;
}

export async function alertEnabled(userId: string, kind: TelegramAlertKind): Promise<boolean> {
  const stored = await prisma.alertPreference.findMany({ where: { userId, kind }, select: { kind: true, enabled: true } });
  return resolveAlertPreferences(stored).find(item => item.kind === kind)?.enabled ?? false;
}

async function renderAlerts(userId: string) {
  const stored = await prisma.alertPreference.findMany({ where: { userId }, select: { kind: true, enabled: true } });
  const preferences = resolveAlertPreferences(stored);
  const keyboard = new InlineKeyboard();
  preferences.forEach(item => {
    keyboard.text(`${item.enabled ? '✅' : '⬜'} ${TELEGRAM_ALERT_LABELS[item.kind]}`, `al:${TELEGRAM_ALERT_KINDS.indexOf(item.kind)}`).row();
  });
  const text = [
    '<b>Alerts</b>',
    'Tap an alert to turn it on or off. Alerts are sent here as private messages.',
  ].join('\n\n');
  return { text, keyboard };
}

export function registerAlertCommands(bot: Bot, webBaseUrl: string) {
  const notLinked = 'Link your Femeora account first with /start, then come back to /alerts.';

  bot.command('alerts', async context => {
    if (context.chat.type !== 'private') {
      await context.reply('Alerts are managed in a private chat with the bot.');
      return;
    }
    const userId = context.from ? await linkedUserId(context.from.id) : null;
    if (!userId) {
      await context.reply(notLinked);
      return;
    }
    const { text, keyboard } = await renderAlerts(userId);
    await context.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
  });

  bot.callbackQuery('rc:no', async context => {
    await context.editMessageReplyMarkup({
      reply_markup: new InlineKeyboard().webApp(
        'Manage position',
        new URL('/tg/positions', webBaseUrl).toString(),
      ),
    }).catch(() => undefined);
    await context.answerCallbackQuery({ text: 'OK, no callout.' });
  });

  bot.callbackQuery(/^al:(\d)$/, async context => {
    const kind = TELEGRAM_ALERT_KINDS[Number(context.match[1])];
    const userId = kind ? await linkedUserId(context.from.id) : null;
    if (!kind || !userId) {
      await context.answerCallbackQuery({ text: notLinked, show_alert: true });
      return;
    }
    const enabled = !(await alertEnabled(userId, kind));
    await prisma.alertPreference.upsert({
      where: { userId_kind: { userId, kind } },
      create: { userId, kind, enabled },
      update: { enabled },
    });
    const { text, keyboard } = await renderAlerts(userId);
    await context.editMessageText(text, { parse_mode: 'HTML', reply_markup: keyboard });
    await context.answerCallbackQuery({ text: `${TELEGRAM_ALERT_LABELS[kind]}: ${enabled ? 'on' : 'off'}` });
  });
}
