import { prisma } from '@fomeora/database';
import type { FastifyRequest } from 'fastify';

import { verifyTelegramInitData } from '../security/telegram-init-data.js';

export const TELEGRAM_INIT_DATA_HEADER = 'x-telegram-init-data';

export interface ClientSource {
  source: 'web' | 'telegram';
  tgChatId: bigint | null;
}

const WEB_SOURCE: ClientSource = { source: 'web', tgChatId: null };

/**
 * Attributes an action to Telegram only when the request carries fresh, correctly signed
 * initData whose Telegram user is the one linked to the signed-in Femeora user.
 * Anything else is attributed to web, so the value cannot be spoofed from a plain browser.
 * Group chat attribution (`tgChatId`) arrives with group mode and stays null until then.
 */
export async function resolveClientSource(
  request: FastifyRequest,
  userId: string,
  botToken = process.env.TELEGRAM_BOT_TOKEN,
): Promise<ClientSource> {
  const header = request.headers[TELEGRAM_INIT_DATA_HEADER];
  const initData = Array.isArray(header) ? header[0] : header;
  if (!initData || !botToken) return WEB_SOURCE;
  try {
    const verified = verifyTelegramInitData({ initData, botToken });
    if (!verified.user) return WEB_SOURCE;
    const account = await prisma.telegramAccount.findUnique({
      where: { tgUserId: BigInt(verified.user.id) },
      select: { userId: true },
    });
    return account?.userId === userId ? { source: 'telegram', tgChatId: null } : WEB_SOURCE;
  } catch {
    return WEB_SOURCE;
  }
}
