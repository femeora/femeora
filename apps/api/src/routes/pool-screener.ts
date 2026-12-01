import { prisma } from '@fomeora/database';
import { rawUnitsToDecimal } from '@fomeora/sdk';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { pegDeviation, STABLE_BIN_STEP_MAX_BPS } from '../core/pools/peg.js';

import { valuePool24h } from './pools.js';

const DAY_MS = 86_400_000;
const CACHE_TTL_MS = 30_000;
const MAX_POOLS = 500;

const numberParam = z.coerce.number().finite().nonnegative();

const screenerQuerySchema = z.object({
  type: z.enum(['DLMM', 'DAMM']).optional(),
  q: z.string().trim().min(1).max(66).optional(),
  tvlMin: numberParam.optional(),
  tvlMax: numberParam.optional(),
  volumeMin: numberParam.optional(),
  volumeMax: numberParam.optional(),
  feeTvlMin: numberParam.optional(),
  volatilityMin: numberParam.optional(),
  binStep: z.coerce.number().int().nonnegative().optional(),
  binStepMax: z.coerce.number().int().nonnegative().optional(),
  pegDeviationMin: z.coerce.number().int().nonnegative().optional(),
  age: z.enum(['24h', '7d', 'all']).default('all'),
  calloutsMin: z.coerce.number().int().nonnegative().optional(),
  preset: z
    .enum([
      'hot_fees',
      'most_called',
      'fresh',
      'just_graduated',
      'tightest_peg',
      'stable_fee_tvl',
      'depeg_buyer',
    ])
    .optional(),
  sort: z.enum(['feeTvl', 'tvl', 'volume', 'callouts', 'volatility', 'newest', 'tightness', 'depeg']).optional(),
  limit: z.coerce.number().int().min(1).max(20).default(5),
  cursor: z.coerce.number().int().min(0).max(MAX_POOLS).default(0),
});
type ScreenerQuery = z.infer<typeof screenerQuerySchema>;

interface ScreenerRow {
  address: string;
  type: 'DLMM' | 'DAMM';
  pair: string;
  tokenX: { symbol: string; logoUrl: string | null };
  tokenY: { symbol: string; logoUrl: string | null };
  tvlQuote: string | null;
  fee24hQuote: string | null;
  feeTvl24h: string | null;
  volume24hQuote: string | null;
  callouts24h: number;
  volatilityBins24h: number;
  binStep: number;
  ageHours: number | null;
  crowding: 'low' | 'medium' | 'high' | 'unavailable';
  /** Distance from the 1.0 peg in bps and the discounted token symbol; null outside tight-bin pools. */
  pegDeviationBps: number | null;
  discountedAsset: string | null;
}

// Presets are applied before explicit filters so a caller can still tighten them.
const PRESET_TVL_FLOOR = 1_000;
const PRESETS: Record<NonNullable<ScreenerQuery['preset']>, Partial<ScreenerQuery>> = {
  hot_fees: { sort: 'feeTvl', tvlMin: PRESET_TVL_FLOOR },
  most_called: { sort: 'callouts', calloutsMin: 1 },
  fresh: { sort: 'newest', age: '24h', tvlMin: PRESET_TVL_FLOOR },
  just_graduated: { sort: 'newest', type: 'DAMM', age: '7d' },
  // Stable-pair views: tight-bin DLMM pools (bin step of 5 bp or less).
  tightest_peg: { sort: 'tightness', type: 'DLMM', binStepMax: STABLE_BIN_STEP_MAX_BPS },
  // Stable pools whose price has moved at least 10 bps off the peg: one side trades at a discount.
  depeg_buyer: {
    sort: 'depeg',
    type: 'DLMM',
    binStepMax: STABLE_BIN_STEP_MAX_BPS,
    pegDeviationMin: 10,
  },
  stable_fee_tvl: {
    sort: 'feeTvl',
    type: 'DLMM',
    binStepMax: STABLE_BIN_STEP_MAX_BPS,
    tvlMin: PRESET_TVL_FLOOR,
  },
};

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function toNumber(value: string | null) {
  return value === null ? null : Number(value);
}

// One entry per chain: alternating requests from two chains must not evict each other, because a
// miss recomputes every row with heavy database reads.
const rowCache = new Map<number, { expiresAt: number; rows: ScreenerRow[] }>();

async function loadRows(chainId: number): Promise<ScreenerRow[]> {
  const cached = rowCache.get(chainId);
  if (cached && cached.expiresAt > Date.now()) return cached.rows;
  const now = Date.now();
  const cutoff = new Date(now - DAY_MS);
  const pools = await prisma.pool.findMany({
    where: { chainId, canonical: true, visible: true },
    orderBy: [{ createdBlock: 'desc' }, { address: 'asc' }],
    take: MAX_POOLS,
  });
  if (pools.length === 0) return [];
  const poolIds = pools.map(pool => pool.id);
  const addresses = [...new Set(pools.flatMap(pool => [pool.tokenX.toLowerCase(), pool.tokenY.toLowerCase()]))];

  const [swaps, references, latestReferences, callouts, blocks, catalog, display] = await Promise.all([
    prisma.swap.findMany({
      where: { poolId: { in: poolIds }, canonical: true, timestamp: { gte: cutoff } },
      orderBy: [{ timestamp: 'asc' }, { logIndex: 'asc' }],
      select: { poolId: true, timestamp: true, tokenIn: true, amountIn: true, totalFee: true, binCrossings: true },
    }),
    prisma.referenceCandle.findMany({
      where: { poolId: { in: poolIds }, interval: '1m', bucketStart: { gte: cutoff } },
      orderBy: { bucketStart: 'asc' },
      select: { poolId: true, bucketStart: true, close: true },
    }),
    prisma.referenceCandle.findMany({
      where: { poolId: { in: poolIds }, interval: '1h' },
      orderBy: { bucketStart: 'desc' },
      distinct: ['poolId'],
      select: { poolId: true, close: true },
    }),
    prisma.callout.groupBy({
      by: ['poolId'],
      where: { poolId: { in: poolIds }, canonical: true, hidden: false, deletedAt: null, createdAt: { gte: cutoff } },
      _count: { _all: true },
    }),
    prisma.canonicalBlock.findMany({
      where: { chainId, canonical: true, blockNumber: { in: pools.map(pool => pool.createdBlock) } },
      select: { blockNumber: true, timestamp: true },
    }),
    prisma.assetCatalog.findMany({ where: { chainId, address: { in: addresses } }, select: { address: true, symbol: true, logoUrl: true } }),
    prisma.assetDisplayConfig.findMany({ where: { chainId, address: { in: addresses } }, select: { address: true, logoUrl: true } }),
  ]);

  const groupBy = <T extends { poolId: string }>(items: readonly T[]) => {
    const map = new Map<string, T[]>();
    for (const item of items) {
      const list = map.get(item.poolId);
      if (list) list.push(item);
      else map.set(item.poolId, [item]);
    }
    return map;
  };
  const swapsByPool = groupBy(swaps);
  const referencesByPool = groupBy(references);
  const latestByPool = new Map(latestReferences.map(item => [item.poolId, item]));
  const calloutsByPool = new Map(callouts.map(item => [item.poolId, item._count._all]));
  const blockTime = new Map(blocks.map(block => [block.blockNumber.toString(), block.timestamp]));
  const catalogByAddress = new Map(catalog.map(asset => [asset.address.toLowerCase(), asset]));
  const logoByAddress = new Map(display.map(asset => [asset.address.toLowerCase(), asset.logoUrl]));
  const token = (address: string) => {
    const asset = catalogByAddress.get(address.toLowerCase());
    return {
      symbol: asset?.symbol || shortAddress(address),
      logoUrl: logoByAddress.get(address.toLowerCase()) ?? asset?.logoUrl ?? null,
    };
  };

  const rows = pools.map((pool): ScreenerRow => {
    const poolSwaps = swapsByPool.get(pool.id) ?? [];
    const valuation = valuePool24h(
      pool,
      poolSwaps,
      referencesByPool.get(pool.id) ?? [],
      latestByPool.get(pool.id) ?? null,
    );
    const { canValue, quoteDecimals, tvlRaw, volume24hRaw, fee24hRaw, feeAvailable } = valuation;
    const tvlQuote = tvlRaw === null || quoteDecimals === null ? null : rawUnitsToDecimal(tvlRaw, quoteDecimals, 18);
    const volume24hQuote = !canValue || quoteDecimals === null ? null : rawUnitsToDecimal(volume24hRaw, quoteDecimals, 18);
    const fee24hQuote = !feeAvailable || quoteDecimals === null ? null : rawUnitsToDecimal(fee24hRaw, quoteDecimals, 18);
    const tvl = toNumber(tvlQuote);
    const fee = toNumber(fee24hQuote);
    // Historical fee / TVL over the last 24h. This is not an APY and is never labelled as one.
    const feeTvl24h = tvl !== null && tvl > 0 && fee !== null ? (fee / tvl).toFixed(8) : null;
    const createdAt = blockTime.get(pool.createdBlock.toString());
    const peg = pegDeviation({
      type: pool.type === 'DAMM' ? 'DAMM' : 'DLMM',
      activeBin: pool.activeBin,
      binStep: pool.binStep,
    });
    const tokenX = token(pool.tokenX);
    const tokenY = token(pool.tokenY);
    return {
      address: pool.address.toLowerCase(),
      type: pool.type === 'DAMM' ? 'DAMM' : 'DLMM',
      pair: `${tokenX.symbol}/${tokenY.symbol}`,
      tokenX,
      tokenY,
      tvlQuote,
      fee24hQuote,
      feeTvl24h,
      volume24hQuote,
      callouts24h: calloutsByPool.get(pool.id) ?? 0,
      volatilityBins24h: poolSwaps.reduce((sum, swap) => sum + (swap.binCrossings ?? 0), 0),
      binStep: pool.binStep,
      ageHours: createdAt ? Math.max(0, (now - createdAt.getTime()) / 3_600_000) : null,
      // Crowding (Brief v5 T6) is not indexed yet; report it honestly instead of guessing.
      crowding: 'unavailable',
      pegDeviationBps: peg?.bps ?? null,
      discountedAsset: peg ? (peg.discounted === 'X' ? tokenX.symbol : tokenY.symbol) : null,
    };
  });
  rowCache.set(chainId, { expiresAt: now + CACHE_TTL_MS, rows });
  return rows;
}

function applyQuery(rows: readonly ScreenerRow[], query: ScreenerQuery) {
  const effective: ScreenerQuery = { ...query, ...(query.preset ? PRESETS[query.preset] : {}) };
  // Explicit params override preset defaults.
  for (const key of Object.keys(query) as (keyof ScreenerQuery)[]) {
    if (key === 'preset' || key === 'cursor' || key === 'limit') continue;
    const value = query[key];
    if (value !== undefined && !(key === 'age' && value === 'all')) {
      (effective as Record<string, unknown>)[key] = value;
    }
  }
  const search = effective.q?.toLowerCase();
  const maxAge = effective.age === '24h' ? 24 : effective.age === '7d' ? 168 : null;
  const filtered = rows.filter(row => {
    if (effective.type && row.type !== effective.type) return false;
    if (search && !row.pair.toLowerCase().includes(search) && !row.address.includes(search)
      && !row.tokenX.symbol.toLowerCase().includes(search) && !row.tokenY.symbol.toLowerCase().includes(search)) return false;
    const tvl = toNumber(row.tvlQuote);
    const volume = toNumber(row.volume24hQuote);
    const feeTvl = toNumber(row.feeTvl24h);
    if (effective.tvlMin !== undefined && (tvl === null || tvl < effective.tvlMin)) return false;
    if (effective.tvlMax !== undefined && (tvl === null || tvl > effective.tvlMax)) return false;
    if (effective.volumeMin !== undefined && (volume === null || volume < effective.volumeMin)) return false;
    if (effective.volumeMax !== undefined && (volume === null || volume > effective.volumeMax)) return false;
    if (effective.feeTvlMin !== undefined && (feeTvl === null || feeTvl < effective.feeTvlMin)) return false;
    if (effective.volatilityMin !== undefined && row.volatilityBins24h < effective.volatilityMin) return false;
    if (effective.binStep !== undefined && row.binStep !== effective.binStep) return false;
    if (effective.binStepMax !== undefined && row.binStep > effective.binStepMax) return false;
    if (effective.pegDeviationMin !== undefined
      && (row.pegDeviationBps === null || row.pegDeviationBps < effective.pegDeviationMin)) return false;
    if (effective.calloutsMin !== undefined && row.callouts24h < effective.calloutsMin) return false;
    if (maxAge !== null && (row.ageHours === null || row.ageHours > maxAge)) return false;
    return true;
  });
  const sortKey = effective.sort ?? 'feeTvl';
  const value = (row: ScreenerRow): number | null => {
    switch (sortKey) {
      case 'tvl': return toNumber(row.tvlQuote);
      case 'volume': return toNumber(row.volume24hQuote);
      case 'callouts': return row.callouts24h;
      case 'volatility': return row.volatilityBins24h;
      case 'newest': return row.ageHours === null ? null : -row.ageHours;
      case 'tightness': return -row.binStep;
      case 'depeg': return row.pegDeviationBps;
      default: return toNumber(row.feeTvl24h);
    }
  };
  // Descending, unknown values last, address as a stable tie-breaker so cursors are deterministic.
  return [...filtered].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left === null && right === null) return a.address.localeCompare(b.address);
    if (left === null) return 1;
    if (right === null) return -1;
    return right - left || a.address.localeCompare(b.address);
  });
}

export async function registerPoolScreenerRoutes(app: FastifyInstance, chainId: number) {
  app.get(
    '/v1/pools/screener',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const parsed = screenerQuerySchema.safeParse(request.query);
      if (!parsed.success) return reply.status(400).send({ error: 'INVALID_QUERY' });
      const rows = await loadRows(chainId);
      const sorted = applyQuery(rows, parsed.data);
      const start = parsed.data.cursor;
      const page = sorted.slice(start, start + parsed.data.limit);
      const next = start + page.length;
      reply.header('cache-control', 'public, max-age=30');
      return {
        data: page,
        nextCursor: next < sorted.length ? String(next) : null,
        generatedAt: new Date().toISOString(),
      };
    },
  );
}
