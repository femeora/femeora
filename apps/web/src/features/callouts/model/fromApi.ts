import { priceFromBinX18 } from '@fomeora/sdk';

import type { ApiCallout, ApiCandle, ApiPoolAsset, ApiPoolDetail } from '@/lib/api/types';
import { tokenMeta, tokenSymbol } from '@/lib/tokens';
import type { BinShape } from '@/types/callout';

import type { Callout } from './callout';

function number(value: string | null, fallback = 0): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function shape(value: number): BinShape {
  if (value === 1) return 'curve';
  if (value === 2) return 'bid-ask';
  return 'spot';
}

function elapsedLabel(timestamp: string, now: Date): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - new Date(timestamp).getTime()) / 1_000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

function percentFromActive(bin: number, active: number, step: number): number {
  try {
    const price = Number(priceFromBinX18(bin, step));
    const activePrice = Number(priceFromBinX18(active, step));
    return activePrice === 0 ? 0 : (price / activePrice - 1) * 100;
  } catch {
    return 0;
  }
}

function candleDistance(createdAt: string, candles: readonly ApiCandle[]): number {
  if (candles.length === 0) return 0;
  const created = new Date(createdAt).getTime();
  let closest = 0;
  let distance = Number.POSITIVE_INFINITY;
  candles.forEach((candle, index) => {
    const candidate = Math.abs(new Date(candle.timestamp).getTime() - created);
    if (candidate < distance) {
      distance = candidate;
      closest = index;
    }
  });
  return Math.max(0, candles.length - 1 - closest);
}

export function apiCalloutToCallout(
  callout: ApiCallout,
  pool: Pick<ApiPoolDetail, 'activeBin' | 'binStep' | 'quoteToken' | 'tokenX' | 'tokenY' | 'type'>,
  candles: readonly ApiCandle[],
  now = new Date(),
  assetsByAddress: ReadonlyMap<string, ApiPoolAsset> = new Map()
): Callout {
  const active = pool.activeBin ?? 0;
  const currentPrice = number(
    candles.at(-1)?.close ?? null,
    number(callout.pool.currentPrice, number(callout.priceAtPost, 0))
  );
  const priceAtPost = number(callout.priceAtPost, currentPrice);
  const lowerPct =
    pool.type === 'DAMM' ? -100 : percentFromActive(callout.lowerBin, active, pool.binStep);
  const upperPct =
    pool.type === 'DAMM' ? 100 : percentFromActive(callout.upperBin, active, pool.binStep);
  const handle = callout.user.handle.replace(/^@/, '');
  const quoteAddress = pool.quoteToken ?? pool.tokenY;
  const baseAddress =
    quoteAddress.toLowerCase() === pool.tokenX.toLowerCase() ? pool.tokenY : pool.tokenX;
  const baseAsset = assetsByAddress.get(baseAddress.toLowerCase());
  const quoteAsset = assetsByAddress.get(quoteAddress.toLowerCase());
  const baseSupply = baseAsset?.totalSupplyRaw
    ? Number(baseAsset.totalSupplyRaw) / (10 ** baseAsset.decimals)
    : 0;
  const baseMeta = tokenMeta(baseAddress);
  const quoteMeta = tokenMeta(quoteAddress);
  const initials = (callout.user.name ?? handle)
    .split(/\s+/)
    .map(part => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return {
    id: callout.id,
    owner: callout.position.owner,
    kind: callout.kind,
    launchId: callout.launchId,
    createdAt: callout.createdAt,
    caller: {
      id: callout.user.id,
      handle,
      name: callout.user.name ?? handle,
      initials,
      avatarUrl: callout.user.avatarUrl,
      verified: callout.user.xVerified,
    },
    postedAgo: elapsedLabel(callout.createdAt, now),
    caption: callout.caption,
    edited: callout.captionEditedAt !== null,
    pool: {
      chainId: callout.chainId,
      address: callout.pool.address,
      base: baseAsset?.symbol ?? tokenSymbol(baseAddress),
      quote: quoteAsset?.symbol ?? tokenSymbol(quoteAddress),
      baseAddress,
      quoteAddress,
      baseName: baseAsset?.name ?? baseMeta.name,
      quoteName: quoteAsset?.name ?? quoteMeta.name,
      baseLogoUrl: baseAsset?.logoUrl ?? baseMeta.logo,
      quoteLogoUrl: quoteAsset?.logoUrl ?? quoteMeta.logo,
      tokenX: pool.tokenX,
      tokenY: pool.tokenY,
      type: pool.type,
      binStepBps: pool.binStep,
      supply: Number.isFinite(baseSupply) && baseSupply > 0 ? baseSupply : 1,
    },
    shape: shape(callout.shape),
    minPct: Math.min(lowerPct, upperPct),
    maxPct: Math.max(lowerPct, upperPct),
    sizeUsd: number(callout.position.valueQuote, number(callout.sizeAtPost)),
    earnedUsd: number(callout.position.earnedQuote),
    showSize: callout.showSize,
    closed: callout.position.status === 'closed',
    inRangePct: callout.antiShill.inRangePercentage,
    heldHours: number(callout.antiShill.heldDurationSeconds) / 3_600,
    tailers: callout.stats.tails,
    tailedValueQuote: number(callout.stats.tailedValueQuote),
    rewardsActive: callout.stats.rewardsActive,
    rewards: callout.stats.rewards.map(reward => {
      const asset = assetsByAddress.get(reward.token.toLowerCase());
      const decimals = asset?.decimals ?? 18;
      return {
        token: reward.token,
        symbol: asset?.symbol ?? tokenSymbol(reward.token),
        amount: number(reward.amount) / 10 ** decimals,
      };
    }),
    likes: callout.stats.likes,
    reposts: callout.stats.reposts,
    replies: callout.stats.replies,
    quotes: callout.stats.quotes,
    viewer: callout.viewer,
    views: callout.stats.views,
    comments: callout.comments.map(comment => ({
      id: comment.id,
      parentId: comment.parentId,
      kind: comment.kind,
      body: comment.body,
      createdAt: comment.createdAt,
      caller: {
        id: comment.user.id,
        handle: comment.user.handle.replace(/^@/, ''),
        name: comment.user.name ?? comment.user.handle,
        initials: (comment.user.name ?? comment.user.handle).slice(0, 2).toUpperCase(),
        avatarUrl: comment.user.avatarUrl,
        verified: comment.user.xVerified,
      },
    })),
    mcAtPostUsd: priceAtPost,
    mcNowUsd: currentPrice,
    quickExitMinutes: callout.antiShill.quickExitMinutes,
    oppositeSide: callout.antiShill.hasOppositeSide,
    valuation: 'quote',
    rangeBins: { lower: callout.lowerBin, upper: callout.upperBin, active },
    isDevOrTopHolder: callout.antiShill.isDevOrTopHolder,
    isFreshWallet: callout.antiShill.isFreshWallet,
    selfTailDetected: callout.antiShill.selfTailDetected,
    updates: callout.updates.map(update => ({
      text:
        update.caption ??
        ((update.type === 'Rebalanced' || update.type === 'Migrated') &&
        update.lowerBin !== null && update.upperBin !== null
          ? `${update.type} into Position #${update.positionId} · bins ${update.lowerBin}–${update.upperBin}`
          : update.type),
      ago: elapsedLabel(update.timestamp, now),
    })),
    candlesAgo: candleDistance(callout.createdAt, candles),
  };
}

export function apiFeedCalloutToCallout(
  callout: ApiCallout,
  now = new Date(),
  assetsByAddress: ReadonlyMap<string, ApiPoolAsset> = new Map()
): Callout {
  return apiCalloutToCallout(
    callout,
    {
      activeBin: callout.pool.activeBin,
      binStep: callout.pool.binStep,
      quoteToken: callout.pool.quoteToken,
      tokenX: callout.pool.tokenX,
      tokenY: callout.pool.tokenY,
      type: callout.pool.type,
    },
    [],
    now,
    assetsByAddress
  );
}
