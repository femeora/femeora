import { prisma } from '@fomeora/database';
import { resolveAlertPreferences, TelegramAlertUpdateSchema } from '@fomeora/types';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import {
  createSession,
  resolveSession,
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_OPTIONS,
} from '../core/auth/session.js';
import { TelegramInitDataError, verifyTelegramInitData } from '../core/security/telegram-init-data.js';
import { pickTelegramHandle } from '../core/telegram/handle.js';

const telegramAuthSchema = z.object({
  initData: z.string().min(1).max(16_384),
  defaultWallet: z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional(),
});

export async function registerTelegramRoutes(
  app: FastifyInstance,
  options: { botToken?: string },
) {
  app.post(
    '/v1/telegram/auth',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (request, reply) => {
      if (!options.botToken) {
        return reply.status(503).send({ error: 'TELEGRAM_NOT_CONFIGURED' });
      }
      const parsed = telegramAuthSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send({ error: 'INVALID_TELEGRAM_AUTH' });

      let telegram;
      try {
        telegram = verifyTelegramInitData({
          initData: parsed.data.initData,
          botToken: options.botToken,
        });
      } catch (error) {
        const code = error instanceof TelegramInitDataError ? error.code : 'INIT_DATA_HASH_INVALID';
        return reply.status(401).send({ error: code });
      }
      if (!telegram.user) {
        return reply.status(400).send({ error: 'TELEGRAM_USER_REQUIRED' });
      }

      const session = await resolveSession(request.cookies[SESSION_COOKIE_NAME]);
      const defaultWallet = parsed.data.defaultWallet?.toLowerCase() ?? null;
      if (defaultWallet && !session?.user.wallets.some(wallet => wallet.address === defaultWallet)) {
        return reply.status(403).send({ error: 'WALLET_NOT_LINKED' });
      }

      const tgUserId = BigInt(telegram.user.id);
      const existingByTelegram = await prisma.telegramAccount.findUnique({
        where: { tgUserId },
        include: { user: true },
      });
      if (existingByTelegram && session && existingByTelegram.userId !== session.userId) {
        return reply.status(409).send({ error: 'TELEGRAM_ACCOUNT_ALREADY_LINKED' });
      }

      if (session) {
        const existingByUser = await prisma.telegramAccount.findUnique({
          where: { userId: session.userId },
          select: { tgUserId: true },
        });
        if (existingByUser && existingByUser.tgUserId !== tgUserId) {
          return reply.status(409).send({ error: 'FEMEORA_ACCOUNT_ALREADY_LINKED' });
        }
      }

      const userId = existingByTelegram?.userId ?? session?.userId ?? null;
      const linkedUser = userId
        ? await prisma.user.findUniqueOrThrow({ where: { id: userId } })
        : await prisma.user.create({
            data: {
              xId: null,
              handle: await pickTelegramHandle(
                telegram.user.username,
                async candidate =>
                  (await prisma.user.count({ where: { handle: { equals: candidate, mode: 'insensitive' } } })) > 0,
              ),
              name: [telegram.user.firstName, telegram.user.lastName].filter(Boolean).join(' '),
            },
          });
      const account = await prisma.telegramAccount.upsert({
        where: { tgUserId },
        create: {
          tgUserId,
          userId: linkedUser.id,
          username: telegram.user.username,
          firstName: telegram.user.firstName,
          lastName: telegram.user.lastName,
          language: telegram.user.languageCode,
          defaultWallet,
        },
        update: {
          username: telegram.user.username,
          firstName: telegram.user.firstName,
          lastName: telegram.user.lastName,
          language: telegram.user.languageCode,
          ...(defaultWallet ? { defaultWallet } : {}),
        },
      });

      if (!session) {
        const sessionToken = await createSession(linkedUser.id);
        reply.setCookie(SESSION_COOKIE_NAME, sessionToken, SESSION_COOKIE_OPTIONS);
      }

      return {
        telegramUserId: account.tgUserId.toString(),
        username: account.username,
        defaultWallet: account.defaultWallet,
        xLinked: linkedUser.xId !== null,
        linkedAt: account.createdAt.toISOString(),
      };
    },
  );

  app.delete(
    '/v1/telegram/auth',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const session = await resolveSession(request.cookies[SESSION_COOKIE_NAME]);
      if (!session) return reply.status(401).send({ error: 'AUTHENTICATION_REQUIRED' });
      await prisma.telegramAccount.deleteMany({ where: { userId: session.userId } });
      return reply.status(204).send();
    },
  );

  app.get('/v1/telegram/alerts', async (request, reply) => {
    const session = await resolveSession(request.cookies[SESSION_COOKIE_NAME]);
    if (!session) return reply.status(401).send({ error: 'AUTHENTICATION_REQUIRED' });
    const stored = await prisma.alertPreference.findMany({
      where: { userId: session.userId },
      select: { kind: true, enabled: true },
    });
    return { data: resolveAlertPreferences(stored) };
  });

  app.put(
    '/v1/telegram/alerts',
    { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const session = await resolveSession(request.cookies[SESSION_COOKIE_NAME]);
      if (!session) return reply.status(401).send({ error: 'AUTHENTICATION_REQUIRED' });
      const parsed = TelegramAlertUpdateSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send({ error: 'INVALID_ALERT_PREFERENCE' });
      await prisma.alertPreference.upsert({
        where: { userId_kind: { userId: session.userId, kind: parsed.data.kind } },
        create: { userId: session.userId, kind: parsed.data.kind, enabled: parsed.data.enabled },
        update: { enabled: parsed.data.enabled },
      });
      const stored = await prisma.alertPreference.findMany({
        where: { userId: session.userId },
        select: { kind: true, enabled: true },
      });
      return { data: resolveAlertPreferences(stored) };
    },
  );
}
