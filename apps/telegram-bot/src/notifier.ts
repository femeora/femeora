import { prisma } from '@fomeora/database';
import { CHAINS, DEFAULT_CHAIN_SLUG, type ChainSlug, type TelegramAlertKind } from '@fomeora/types';
import { GrammyError, InlineKeyboard, type Api } from 'grammy';

import { alertEnabled } from './alerts.js';
import { buildCalloutCard, createCalloutClient } from './callout-card.js';

const OUTBOX_CURSOR = 'outbox.notification';
const OUTBOX_INTERVAL_MS = 10_000;
const RANGE_INTERVAL_MS = 30_000;
const SEND_SPACING_MS = 50; // ~20 messages/s, below Telegram's 30/s global limit
const BATCH = 100;

const CALLOUT_UPDATE_TYPES = new Set(['callout_closed', 'callout_rebalanced', 'callout_trimmed']);
const NEW_CALLOUT_TYPE = 'callout_new';
const CALLOUT_UPDATE_TEXT: Record<string, string> = {
  callout_closed: 'closed their position',
  callout_rebalanced: 'rebalanced their position',
  callout_trimmed: 'removed a large part of their position',
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface NotifierOptions {
  api: Api;
  apiBaseUrl: string;
  webBaseUrl: string;
  chainId: number;
  /** Chain served by this options object; omitted means the default chain. */
  chain?: ChainSlug;
  explorerUrl?: string | undefined;
}

const chainOf = (options: NotifierOptions): ChainSlug => options.chain ?? DEFAULT_CHAIN_SLUG;

/** The default chain keeps its original cursor names; other chains get a suffixed cursor of their own. */
const cursorName = (base: string, options: NotifierOptions) =>
  chainOf(options) === DEFAULT_CHAIN_SLUG ? base : `${base}.${chainOf(options)}`;

/** Mini App and app links carry `chain` for non-default chains so the web app opens on the right one. */
function appLink(options: NotifierOptions, path: string): string {
  const url = new URL(path, options.webBaseUrl);
  if (chainOf(options) !== DEFAULT_CHAIN_SLUG) url.searchParams.set('chain', chainOf(options));
  return url.toString();
}

/** Short chain label for alert text; empty for the default chain so existing messages are unchanged. */
const chainLabel = (options: NotifierOptions) =>
  chainOf(options) === DEFAULT_CHAIN_SLUG ? '' : ` on ${CHAINS[chainOf(options)].name}`;

/**
 * Delivers each alert at most once per (chat, event): the dedup row is written before sending
 * and removed again only when a retry is safe (rate limit or transient network failure).
 */
async function deliver(
  options: NotifierOptions,
  input: { chatId: bigint; kind: TelegramAlertKind; dedupKey: string; calloutId?: string; text: string; button?: { label: string; path: string }; markup?: InlineKeyboard; photo?: string },
): Promise<boolean> {
  try {
    await prisma.telegramMessage.create({
      data: { chatId: input.chatId, kind: input.kind, dedupKey: input.dedupKey, calloutId: input.calloutId ?? null },
    });
  } catch {
    return false; // already delivered
  }
  // DMs are private chats, so buttons open the Mini App itself rather than an external browser.
  const markup = input.markup ?? (input.button
    ? new InlineKeyboard().webApp(input.button.label, appLink(options, input.button.path))
    : undefined);
  try {
    const sent = input.photo
      ? await options.api.sendPhoto(Number(input.chatId), input.photo, {
          caption: input.text,
          parse_mode: 'HTML',
          ...(markup ? { reply_markup: markup } : {}),
        })
      : await options.api.sendMessage(Number(input.chatId), input.text, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          ...(markup ? { reply_markup: markup } : {}),
        });
    await prisma.telegramMessage.update({ where: { dedupKey: input.dedupKey }, data: { messageId: sent.message_id } });
    await sleep(SEND_SPACING_MS);
    return true;
  } catch (error) {
    if (error instanceof GrammyError && error.error_code === 429) {
      await prisma.telegramMessage.delete({ where: { dedupKey: input.dedupKey } }).catch(() => undefined);
      await sleep(((error.parameters.retry_after ?? 5) + 1) * 1_000);
      return false;
    }
    if (!(error instanceof GrammyError)) {
      await prisma.telegramMessage.delete({ where: { dedupKey: input.dedupKey } }).catch(() => undefined);
    }
    // 403 (bot blocked) and other 4xx are permanent: keep the dedup row so we never retry.
    return false;
  }
}

const calloutClients = new Map<ChainSlug, ReturnType<typeof createCalloutClient>>();
function calloutClient(options: NotifierOptions) {
  const chain = chainOf(options);
  let client = calloutClients.get(chain);
  if (!client) {
    client = createCalloutClient({ apiBaseUrl: options.apiBaseUrl, chain });
    calloutClients.set(chain, client);
  }
  return client;
}

async function pollTailedCalloutUpdates(options: NotifierOptions) {
  const cursor = await prisma.telegramNotifierCursor.findUnique({ where: { name: cursorName(OUTBOX_CURSOR, options) } });
  if (!cursor) {
    const latest = await prisma.outboxEvent.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });
    await prisma.telegramNotifierCursor.create({ data: { name: cursorName(OUTBOX_CURSOR, options), lastId: latest?.id ?? 0n } });
    return; // never replay history on first start
  }
  const events = await prisma.outboxEvent.findMany({
    where: { id: { gt: cursor.lastId }, topic: 'notification.new', canonical: true, chainId: options.chainId },
    orderBy: { id: 'asc' },
    take: BATCH,
    select: { id: true, payload: true },
  });
  for (const event of events) {
    const payload = event.payload as { notificationId?: string; userId?: string; type?: string };
    if (payload.notificationId && payload.userId && payload.type === NEW_CALLOUT_TYPE) {
      const account = await prisma.telegramAccount.findUnique({
        where: { userId: payload.userId },
        select: { tgUserId: true },
      });
      if (account && (await alertEnabled(payload.userId, 'followed_callout'))) {
        const notification = await prisma.notification.findUnique({
          where: { id: payload.notificationId },
          select: { entityId: true },
        });
        const callout = notification?.entityId ? await calloutClient(options).get(notification.entityId).catch(() => null) : null;
        if (callout) {
          const card = buildCalloutCard(callout, options.webBaseUrl, chainOf(options));
          await deliver(options, {
            chatId: account.tgUserId,
            kind: 'followed_callout',
            dedupKey: `tg:notification:${payload.notificationId}`,
            calloutId: callout.id,
            photo: card.photo,
            text: card.caption,
            markup: card.keyboard,
          });
          // A failed send never blocks later events: the dedup row already guards against repeats.
        }
      }
    } else if (payload.notificationId && payload.userId && payload.type && CALLOUT_UPDATE_TYPES.has(payload.type)) {
      const account = await prisma.telegramAccount.findUnique({
        where: { userId: payload.userId },
        select: { tgUserId: true },
      });
      if (account && (await alertEnabled(payload.userId, 'tailed_callout_update'))) {
        const notification = await prisma.notification.findUnique({
          where: { id: payload.notificationId },
          select: { entityId: true, actor: { select: { handle: true } } },
        });
        if (notification?.entityId) {
          const handle = notification.actor?.handle;
          const sent = await deliver(options, {
            chatId: account.tgUserId,
            kind: 'tailed_callout_update',
            dedupKey: `tg:notification:${payload.notificationId}`,
            calloutId: notification.entityId,
            text: `${handle ? `<b>@${escapeHtml(handle)}</b>` : 'A caller you tailed'} ${CALLOUT_UPDATE_TEXT[payload.type]}.`,
            button: { label: 'View callout', path: `/c/${notification.entityId}` },
          });
          if (!sent) {
            const exists = await prisma.telegramMessage.findUnique({
              where: { dedupKey: `tg:notification:${payload.notificationId}` },
              select: { id: true },
            });
            if (!exists) return; // retryable failure: keep the cursor so this event is attempted again
          }
        }
      }
    }
    await prisma.telegramNotifierCursor.update({ where: { name: cursorName(OUTBOX_CURSOR, options) }, data: { lastId: event.id } });
  }
}

const RECEIPT_CURSOR = 'outbox.position-created';
const RECEIPT_MAX_AGE_MS = 60 * 60 * 1_000;

async function pairLabel(poolAddress: string, chainId: number) {
  const pool = await prisma.pool.findFirst({
    where: { chainId, address: poolAddress.toLowerCase() },
    select: { tokenX: true, tokenY: true },
  });
  if (!pool) return null;
  const assets = await prisma.assetCatalog.findMany({
    where: { chainId, address: { in: [pool.tokenX.toLowerCase(), pool.tokenY.toLowerCase()] } },
    select: { address: true, symbol: true },
  });
  const symbol = (address: string) =>
    assets.find(asset => asset.address.toLowerCase() === address.toLowerCase())?.symbol ?? `${address.slice(0, 6)}…${address.slice(-4)}`;
  return `${symbol(pool.tokenX)}/${symbol(pool.tokenY)}`;
}

/** Sends a receipt for each newly confirmed position and, when it has no callout yet, offers to post one. */
async function pollPositionReceipts(options: NotifierOptions) {
  const cursor = await prisma.telegramNotifierCursor.findUnique({ where: { name: cursorName(RECEIPT_CURSOR, options) } });
  if (!cursor) {
    const latest = await prisma.outboxEvent.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });
    await prisma.telegramNotifierCursor.create({ data: { name: cursorName(RECEIPT_CURSOR, options), lastId: latest?.id ?? 0n } });
    return;
  }
  const events = await prisma.outboxEvent.findMany({
    where: { id: { gt: cursor.lastId }, topic: 'position.created', canonical: true, chainId: options.chainId },
    orderBy: { id: 'asc' },
    take: BATCH,
    select: { id: true, createdAt: true, payload: true },
  });
  for (const event of events) {
    const payload = event.payload as { owner?: string; pool?: string; positionId?: string; transactionHash?: string };
    const fresh = Date.now() - event.createdAt.getTime() < RECEIPT_MAX_AGE_MS;
    if (fresh && payload.owner && payload.pool && payload.positionId && payload.transactionHash) {
      const wallet = await prisma.wallet.findUnique({
        where: { address: payload.owner.toLowerCase() },
        select: { user: { select: { id: true, xId: true, telegramAccount: { select: { tgUserId: true } } } } },
      });
      const user = wallet?.user;
      if (user?.telegramAccount && (await alertEnabled(user.id, 'position_receipt'))) {
        const positionId = BigInt(payload.positionId);
        const [callout, tail, pair] = await Promise.all([
          prisma.callout.findUnique({ where: { chainId_positionId: { chainId: options.chainId, positionId } }, select: { id: true } }),
          prisma.tail.findUnique({ where: { chainId_positionId: { chainId: options.chainId, positionId } }, select: { calloutId: true } }),
          pairLabel(payload.pool, options.chainId),
        ]);
        const txLine = options.explorerUrl
          ? `<a href="${new URL(`/tx/${payload.transactionHash}`, options.explorerUrl).toString()}">View transaction</a>`
          : `Transaction <code>${payload.transactionHash}</code>`;
        const lines = [
          `${tail ? '<b>Tail position confirmed</b>' : '<b>Position confirmed</b>'}${chainLabel(options)}`,
          pair ? `${escapeHtml(pair)} · position #${payload.positionId}` : `Position #${payload.positionId}`,
          txLine,
        ];
        const markup = new InlineKeyboard().webApp('Manage position', appLink(options, '/tg/positions'));
        const canAsk = !callout && !tail;
        if (canAsk) {
          if (user.xId) {
            lines.push('', 'Post this position as a callout?');
            markup
              .row()
              .webApp('Yes', appLink(options, `/tg/positions?post=${payload.positionId}`))
              .text('Not now', 'rc:no');
          } else {
            lines.push('', 'Link your X account to post this position as a callout.');
            markup.row().webApp('Link X', appLink(options, '/tg/start'));
          }
        }
        await deliver(options, {
          chatId: user.telegramAccount.tgUserId,
          kind: 'position_receipt',
          dedupKey: `tg:receipt:${options.chainId}:${payload.positionId}`,
          ...(callout ? { calloutId: callout.id } : {}),
          text: lines.join('\n'),
          markup,
        });
      }
    }
    await prisma.telegramNotifierCursor.update({ where: { name: cursorName(RECEIPT_CURSOR, options) }, data: { lastId: event.id } });
  }
}

async function pollRangeChanges(options: NotifierOptions) {
  const accounts = await prisma.telegramAccount.findMany({
    select: { tgUserId: true, userId: true, user: { select: { wallets: { select: { address: true } } } } },
  });
  const owners = new Map<string, { tgUserId: bigint; userId: string }>();
  for (const account of accounts) {
    for (const wallet of account.user.wallets) {
      owners.set(wallet.address.toLowerCase(), { tgUserId: account.tgUserId, userId: account.userId });
    }
  }
  if (owners.size === 0) return;
  const positions = await prisma.position.findMany({
    where: {
      chainId: options.chainId,
      canonical: true,
      status: 'open',
      owner: { in: [...owners.keys()] },
      pool: { type: 'DLMM', activeBin: { not: null } },
    },
    select: { id: true, chainId: true, owner: true, lowerBin: true, upperBin: true, pool: { select: { address: true, activeBin: true } } },
  });
  if (positions.length === 0) return;
  const states = await prisma.telegramRangeState.findMany({
    where: { chainId: options.chainId, positionId: { in: positions.map(position => position.id) } },
  });
  const known = new Map(states.map(state => [state.positionId.toString(), state.inRange]));
  for (const position of positions) {
    const activeBin = position.pool.activeBin!;
    const inRange = activeBin >= position.lowerBin && activeBin <= position.upperBin;
    const previous = known.get(position.id.toString());
    if (previous === inRange) continue;
    // Record state first so a send failure never produces repeated alerts.
    await prisma.telegramRangeState.upsert({
      where: { chainId_positionId: { chainId: position.chainId, positionId: position.id } },
      create: { chainId: position.chainId, positionId: position.id, inRange },
      update: { inRange },
    });
    if (previous === undefined) continue; // first observation: baseline only
    const owner = owners.get(position.owner.toLowerCase());
    const kind: TelegramAlertKind = inRange ? 'back_in_range' : 'out_of_range';
    if (!owner || !(await alertEnabled(owner.userId, kind))) continue;
    await deliver(options, {
      chatId: owner.tgUserId,
      kind,
      dedupKey: `tg:range:${position.chainId}:${position.id}:${inRange ? 'in' : 'out'}:${Date.now() - (Date.now() % RANGE_INTERVAL_MS)}`,
      text: inRange
        ? `Your position #${position.id}${chainLabel(options)} is back in range.`
        : `Your position #${position.id}${chainLabel(options)} is out of range and no longer earning fees.`,
      button: { label: 'Manage position', path: '/tg/positions' },
    });
  }
}

export function startNotifier(input: NotifierOptions | readonly NotifierOptions[]) {
  const chains = Array.isArray(input) ? (input as readonly NotifierOptions[]) : [input as NotifierOptions];
  let stopped = false;
  const loop = async (name: string, intervalMs: number, task: () => Promise<void>) => {
    while (!stopped) {
      try {
        await task();
      } catch (error) {
        console.error(`Telegram notifier ${name} failed`, error instanceof Error ? error.message : 'UNKNOWN');
      }
      await sleep(intervalMs);
    }
  };
  for (const options of chains) {
    const label = chainOf(options);
    void loop(`outbox:${label}`, OUTBOX_INTERVAL_MS, () => pollTailedCalloutUpdates(options));
    void loop(`range:${label}`, RANGE_INTERVAL_MS, () => pollRangeChanges(options));
    void loop(`receipts:${label}`, OUTBOX_INTERVAL_MS, () => pollPositionReceipts(options));
  }
  return () => {
    stopped = true;
  };
}
