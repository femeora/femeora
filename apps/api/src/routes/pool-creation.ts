import { poolFactoryAbi, poolRegistryAbi, tryGetFomeoraDeployment } from '@fomeora/contracts-sdk';
import { Prisma, prisma } from '@fomeora/database';
import { binForPriceX18, PRICE_SCALE, priceFromBinX18, rawUnitsToDecimal } from '@fomeora/sdk';
import { ROBINHOOD_CHAIN_ID } from '@fomeora/types';
import type { FastifyInstance } from 'fastify';
import { encodeAbiParameters, encodeFunctionData, getAddress, keccak256, parseAbi, parseUnits, toHex, zeroAddress, type Address } from 'viem';
import { z } from 'zod';

import { curatedAssets } from '../core/assets/curated.js';
import { robinhoodAssets, robinhoodReferencePrice } from '../core/assets/robinhood.js';
import type { ApiChainClient } from '../core/chain-client.js';

const erc20Abi = parseAbi(['function symbol() view returns (string)', 'function name() view returns (string)', 'function decimals() view returns (uint8)', 'function totalSupply() view returns (uint256)']);
const address = z.string().regex(/^0x[a-fA-F0-9]{40}$/).transform(value => getAddress(value));
const requestSchema = z.object({
  tokenA: address,
  tokenB: address,
  model: z.enum(['DAMM', 'DLMM']),
  feePips: z.number().int().min(1).max(999_999),
  binStepBps: z.number().int().min(0).max(1_000),
  initialPrice: z.string().regex(/^\d+(?:\.\d+)?$/).optional(),
  wallet: address,
}).strict();
const pairReferenceQuerySchema = z.object({ tokenA: address, tokenB: address }).strict();
const ASSET_CACHE_PERSIST_INTERVAL_MS = 15 * 60_000;

// Tracked per chain so one chain's refresh never delays or blocks another's.
const onchainAssetPersistAttemptedAt = new Map<number, number>();
const onchainAssetPersistPromise = new Map<number, Promise<void>>();
let robinhoodAssetPersistAttemptedAt = 0;
let robinhoodAssetPersistPromise: Promise<void> | null = null;

type PairPool = {
  id: string;
  address: string;
  type: string;
  tokenX: string;
  tokenY: string;
  quoteToken: string | null;
  binStep: number;
  baseFeePips: number;
};

function decimalString(value: Prisma.Decimal): string {
  return value.toFixed(18).replace(/\.?0+$/, '') || '0';
}

export function orientPoolPrice(value: Prisma.Decimal, pool: PairPool, tokenA: Address, tokenB: Address): string | null {
  if (!pool.quoteToken || value.lte(0)) return null;
  const a = tokenA.toLowerCase();
  const b = tokenB.toLowerCase();
  const quote = pool.quoteToken.toLowerCase();
  const x = pool.tokenX.toLowerCase();
  const y = pool.tokenY.toLowerCase();
  if (!((a === x && b === y) || (a === y && b === x))) return null;
  if (b === quote) return decimalString(value);
  if (a === quote) return decimalString(new Prisma.Decimal(1).div(value));
  return null;
}

async function metadata(client: ApiChainClient, token: Address) {
  const code = await client.getBytecode({ address: token });
  if (!code || code === '0x') throw new Error('TOKEN_CONTRACT_REQUIRED');
  const [symbol, name, decimals, totalSupply] = await Promise.all([
    client.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }),
    client.readContract({ address: token, abi: erc20Abi, functionName: 'name' }).catch(() => ''),
    client.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
    client.readContract({ address: token, abi: erc20Abi, functionName: 'totalSupply' }),
  ]);
  return { address: token, symbol: String(symbol).slice(0, 64), name: String(name || symbol).slice(0, 128), decimals: Number(decimals), totalSupplyRaw: totalSupply.toString() };
}

async function persistRobinhoodAssets(stocks: Awaited<ReturnType<typeof robinhoodAssets>>) {
  const syncedAt = new Date();
  await prisma.$transaction(stocks.map(asset => prisma.assetCatalog.upsert({
    where: { chainId_address: { chainId: asset.chainId, address: asset.address.toLowerCase() } },
    create: {
      chainId: asset.chainId, address: asset.address.toLowerCase(), source: asset.source,
      sourceAssetId: asset.sourceAssetId, symbol: asset.symbol, name: asset.name, decimals: asset.decimals,
      logoUrl: asset.logoUrl, category: asset.category, isin: asset.isin, status: asset.status,
      totalSupplyRaw: null, currentMultiplier: asset.currentMultiplier, marketStatus: asset.tradingStatus.market,
      extendedStatus: asset.tradingStatus.extended, overnightStatus: asset.tradingStatus.overnight,
      sourceUpdatedAt: syncedAt,
    },
    update: {
      sourceAssetId: asset.sourceAssetId, symbol: asset.symbol, name: asset.name, decimals: asset.decimals,
      logoUrl: asset.logoUrl, category: asset.category, isin: asset.isin, status: asset.status,
      totalSupplyRaw: null, currentMultiplier: asset.currentMultiplier, marketStatus: asset.tradingStatus.market,
      extendedStatus: asset.tradingStatus.extended, overnightStatus: asset.tradingStatus.overnight,
      sourceUpdatedAt: syncedAt,
    },
  })));
}

function persistRobinhoodAssetsIfDue(stocks: Awaited<ReturnType<typeof robinhoodAssets>>) {
  const now = Date.now();
  if (
    robinhoodAssetPersistPromise
    || now - robinhoodAssetPersistAttemptedAt < ASSET_CACHE_PERSIST_INTERVAL_MS
  ) return robinhoodAssetPersistPromise;
  robinhoodAssetPersistAttemptedAt = now;
  robinhoodAssetPersistPromise = persistRobinhoodAssets(stocks)
    .finally(() => { robinhoodAssetPersistPromise = null; });
  return robinhoodAssetPersistPromise;
}

export async function registerPoolCreationRoutes(app: FastifyInstance, chainId: number, client: ApiChainClient) {
  const deployment = tryGetFomeoraDeployment(chainId);

  app.get('/v1/pool-assets', async () => {
    const [pools, displayConfigs, curatedCatalog] = await Promise.all([
      prisma.pool.findMany({ where: { chainId, canonical: true }, select: { tokenX: true, tokenY: true } }),
      prisma.assetDisplayConfig.findMany({ where: { chainId } }),
      prisma.assetCatalog.findMany({ where: { chainId, source: { not: 'robinhood' }, status: 'ASSET_STATUS_ACTIVE' } }),
    ]);
    const displayByAddress = new Map(displayConfigs.map(config => [config.address.toLowerCase(), config]));
    const tokens = [...new Set(pools.flatMap(pool => [pool.tokenX, pool.tokenY]))] as Address[];
    const chainAssets = (await Promise.all(tokens.map(token => metadata(client, token)))).map(asset => ({
      ...asset, chainId, logoUrl: null, category: asset.symbol.toUpperCase().includes('USD') ? 'stablecoin' as const : 'crypto' as const,
      executable: true, source: 'chain' as const, isin: null, tradingStatus: null, currentMultiplier: null,
    }));
    const now = Date.now();
    if (
      !onchainAssetPersistPromise.has(chainId)
      && now - (onchainAssetPersistAttemptedAt.get(chainId) ?? 0) >= ASSET_CACHE_PERSIST_INTERVAL_MS
    ) {
      onchainAssetPersistAttemptedAt.set(chainId, now);
      const persist = prisma.$transaction(chainAssets.map(asset => prisma.assetCatalog.upsert({
        where: { chainId_address: { chainId, address: asset.address.toLowerCase() } },
        create: {
          chainId, address: asset.address.toLowerCase(), source: 'chain', symbol: asset.symbol,
          name: asset.name, decimals: asset.decimals, totalSupplyRaw: asset.totalSupplyRaw,
          totalSupplyUpdatedAt: new Date(),
          logoUrl: null, category: asset.category, status: 'ASSET_STATUS_ACTIVE', sourceUpdatedAt: new Date(),
        },
        update: {
          symbol: asset.symbol, name: asset.name, decimals: asset.decimals,
          totalSupplyRaw: asset.totalSupplyRaw, totalSupplyUpdatedAt: new Date(), sourceUpdatedAt: new Date(),
        },
      })))
        .then(() => undefined)
        .finally(() => { onchainAssetPersistPromise.delete(chainId); });
      onchainAssetPersistPromise.set(chainId, persist);
      void persist.catch(error => {
        app.log.warn({ error }, 'Unable to refresh on-chain token supply cache');
      });
    }
    let stocks: Awaited<ReturnType<typeof robinhoodAssets>> = [];
    // Tokenized stocks exist only on Robinhood Chain; other chains never list them.
    if (chainId === ROBINHOOD_CHAIN_ID) try {
      stocks = await robinhoodAssets(chainId);
      // Catalog persistence must not hold the user-facing request open. The
      // database is a resilience cache; the fetched catalog can be returned now.
      void persistRobinhoodAssetsIfDue(stocks)?.catch(error => {
        app.log.warn({ error }, 'Unable to refresh the Robinhood asset cache');
      });
    } catch {
      const cached = await prisma.assetCatalog.findMany({ where: { chainId: ROBINHOOD_CHAIN_ID, source: 'robinhood', status: 'ASSET_STATUS_ACTIVE' } });
      stocks = cached.map(asset => ({
        address: getAddress(asset.address), symbol: asset.symbol, name: asset.name, decimals: asset.decimals,
        chainId: asset.chainId, totalSupplyRaw: asset.totalSupplyRaw?.toFixed(0) ?? null, logoUrl: asset.logoUrl, category: asset.category === 'etf' ? 'etf' as const : 'stock' as const,
        executable: asset.chainId === chainId, source: 'robinhood' as const, isin: asset.isin,
        sourceAssetId: asset.sourceAssetId ?? '', status: asset.status, currentMultiplier: asset.currentMultiplier,
        tradingStatus: { market: asset.marketStatus, extended: asset.extendedStatus, overnight: asset.overnightStatus },
      }));
    }
    const staticAssets = curatedAssets(chainId).map(asset => ({
      address: getAddress(asset.address), symbol: asset.symbol, name: asset.name, decimals: asset.decimals,
      chainId, totalSupplyRaw: null, logoUrl: null, category: asset.category,
      executable: true, source: 'chain' as const, isin: null,
      tradingStatus: null, currentMultiplier: null,
    }));
    const catalogAssets = curatedCatalog.map(asset => ({
      address: getAddress(asset.address), symbol: asset.symbol, name: asset.name, decimals: asset.decimals,
      chainId: asset.chainId, totalSupplyRaw: asset.totalSupplyRaw?.toFixed(0) ?? null, logoUrl: asset.logoUrl,
      category: asset.category === 'stablecoin' ? 'stablecoin' as const : 'crypto' as const,
      executable: asset.chainId === chainId, source: 'chain' as const, isin: null,
      tradingStatus: null, currentMultiplier: null,
    }));
    const byIdentity = new Map([...staticAssets, ...chainAssets, ...catalogAssets, ...stocks]
      .map(asset => [`${asset.chainId}:${asset.address.toLowerCase()}`, asset]));
    const data = [...byIdentity.values()].map(asset => {
      const display = displayByAddress.get(asset.address.toLowerCase());
      return {
        ...asset,
        totalSupplyRaw: 'totalSupplyRaw' in asset && asset.totalSupplyRaw !== undefined
          ? asset.totalSupplyRaw
          : null,
        // Robinhood's NCW image is often the generic tokenized-asset mark,
        // not the underlying company brand. Only expose a curated database
        // override for Robinhood assets; the web's ticker provider is primary.
        logoUrl: display?.logoUrl ?? (asset.source === 'robinhood' ? null : asset.logoUrl),
        candidateEnabled: display?.candidateEnabled ?? asset.source === 'robinhood',
        candidateRank: display?.candidateRank ?? null,
        candidateQuoteAddress: display?.candidateQuoteAddress ? getAddress(display.candidateQuoteAddress) : null,
      };
    });
    return { data: data.sort((a, b) => Number(b.executable) - Number(a.executable)
      || (a.candidateRank ?? Number.MAX_SAFE_INTEGER) - (b.candidateRank ?? Number.MAX_SAFE_INTEGER)
      || a.symbol.localeCompare(b.symbol)) };
  });

  app.get('/v1/pool-assets/:asset/reference-price', async (request, reply) => {
    const params = z.object({ asset: address }).safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: 'INVALID_ASSET_ADDRESS' });
    const asset = await prisma.assetCatalog.findUnique({
      where: { chainId_address: { chainId, address: params.data.asset.toLowerCase() } },
    });
    if (!asset || asset.source !== 'robinhood' || !asset.currentMultiplier) {
      return reply.status(404).send({ error: 'REFERENCE_PRICE_UNAVAILABLE' });
    }
    try { return await robinhoodReferencePrice(asset.symbol, asset.currentMultiplier); }
    catch { return reply.status(503).send({ error: 'REFERENCE_PRICE_UNAVAILABLE' }); }
  });

  app.get('/v1/pools/reference-price', async (request, reply) => {
    const parsed = pairReferenceQuerySchema.safeParse(request.query);
    if (!parsed.success || parsed.data.tokenA === parsed.data.tokenB) {
      return reply.status(400).send({ error: 'INVALID_TOKEN_PAIR' });
    }
    const { tokenA, tokenB } = parsed.data;
    const a = tokenA.toLowerCase();
    const b = tokenB.toLowerCase();
    const pools = await prisma.pool.findMany({
      where: {
        chainId, canonical: true, visible: true,
        OR: [{ tokenX: a, tokenY: b }, { tokenX: b, tokenY: a }],
      },
      select: { id: true, address: true, type: true, tokenX: true, tokenY: true, quoteToken: true, binStep: true, baseFeePips: true },
    });
    const samePairPools = pools.map(pool => ({
      address: getAddress(pool.address),
      type: pool.type === 'DAMM' ? 'DAMM' as const : 'DLMM' as const,
      binStepBps: pool.binStep,
      feePips: pool.baseFeePips,
    }));
    if (pools.length > 0) {
      const poolIds = pools.map(pool => pool.id);
      const [reference, candle] = await Promise.all([
        prisma.referenceCandle.findFirst({
          where: { poolId: { in: poolIds }, stale: false },
          orderBy: { sourceUpdatedAt: 'desc' },
          select: { poolId: true, close: true, sourceUpdatedAt: true },
        }),
        prisma.candle.findFirst({
          where: { poolId: { in: poolIds }, interval: '1h' },
          orderBy: { bucketStart: 'desc' },
          select: { poolId: true, close: true, bucketStart: true },
        }),
      ]);
      const market = reference ?? candle;
      const sourcePool = market ? pools.find(pool => pool.id === market.poolId) : null;
      const oriented = market && sourcePool ? orientPoolPrice(market.close, sourcePool, tokenA, tokenB) : null;
      if (oriented && sourcePool) {
        return {
          price: oriented,
          source: reference ? 'reference' as const : 'pool' as const,
          sourcePool: getAddress(sourcePool.address),
          generatedAt: (reference?.sourceUpdatedAt ?? candle!.bucketStart).toISOString(),
          samePairPools,
        };
      }
    }

    const catalog = await prisma.assetCatalog.findMany({
      where: { chainId, address: { in: [a, b] } },
    });
    const first = catalog.find(asset => asset.address === a);
    const second = catalog.find(asset => asset.address === b);
    const stock = first?.source === 'robinhood' && first.currentMultiplier ? first
      : second?.source === 'robinhood' && second.currentMultiplier ? second : null;
    const quote = stock === first ? second : first;
    if (stock && quote?.category === 'stablecoin') {
      try {
        const result = await robinhoodReferencePrice(stock.symbol, stock.currentMultiplier!);
        const stockIsTokenA = stock.address === a;
        const price = stockIsTokenA
          ? result.priceUsd
          : decimalString(new Prisma.Decimal(1).div(result.priceUsd));
        return { price, source: 'robinhood' as const, sourcePool: null, generatedAt: result.generatedAt, samePairPools };
      } catch { /* A missing external quote becomes an explicit unknown-price response. */ }
    }
    return { price: null, source: null, sourcePool: null, generatedAt: null, samePairPools };
  });

  app.post('/v1/pools/create-prepare', { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (request, reply) => {
    if (!deployment) return reply.status(503).send({ error: 'PROTOCOL_NOT_DEPLOYED' });
    const parsed = requestSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'INVALID_POOL_PARAMETERS' });
    const input = parsed.data;
    if (input.tokenA === input.tokenB || (input.model === 'DAMM' && input.binStepBps !== 0)
      || (input.model === 'DLMM' && (!input.initialPrice || input.binStepBps === 0))) {
      return reply.status(400).send({ error: 'INVALID_POOL_PARAMETERS' });
    }
    try {
      const aFirst = BigInt(input.tokenA) < BigInt(input.tokenB);
      const token0Address = aFirst ? input.tokenA : input.tokenB;
      const token1Address = aFirst ? input.tokenB : input.tokenA;
      const [token0, token1, permissionless, reserveCap0, reserveCap1] = await Promise.all([
        metadata(client, token0Address), metadata(client, token1Address),
        client.readContract({ address: deployment.poolFactory, abi: poolFactoryAbi, functionName: 'permissionlessCreation' }),
        client.readContract({
          address: deployment.poolFactory,
          abi: poolFactoryAbi,
          functionName: 'tokenReserveCaps',
          args: [token0Address],
        }).catch(() => null),
        client.readContract({
          address: deployment.poolFactory,
          abi: poolFactoryAbi,
          functionName: 'tokenReserveCaps',
          args: [token1Address],
        }).catch(() => null),
      ]);
      if (!permissionless) return reply.status(403).send({ error: 'POOL_CREATION_NOT_PERMISSIONLESS' });
      if (reserveCap0 === 0n || reserveCap1 === 0n) {
        return reply.status(409).send({ error: 'TOKEN_RESERVE_CAP_NOT_CONFIGURED' });
      }
      const model = input.model === 'DAMM' ? 0 : 1;
      const key = { token0: token0Address, token1: token1Address, model, feePips: input.feePips, binStepBps: input.binStepBps } as const;
      const poolId = keccak256(encodeAbiParameters([{ type: 'tuple', components: [
        { name: 'token0', type: 'address' }, { name: 'token1', type: 'address' }, { name: 'model', type: 'uint8' },
        { name: 'feePips', type: 'uint24' }, { name: 'binStepBps', type: 'uint16' },
      ] }], [key]));
      const existingPool = await client.readContract({ address: deployment.poolRegistry, abi: poolRegistryAbi, functionName: 'poolById', args: [poolId] });
      let initialActiveBin: number | null = null;
      let representedPrice: string | null = null;
      if (input.model === 'DLMM') {
        let desired = parseUnits(input.initialPrice!, 18);
        if (!aFirst) desired = PRICE_SCALE * PRICE_SCALE / desired;
        const selectedBin = binForPriceX18(desired, input.binStepBps);
        initialActiveBin = selectedBin;
        const represented = priceFromBinX18(selectedBin, input.binStepBps);
        representedPrice = rawUnitsToDecimal(aFirst ? represented : PRICE_SCALE * PRICE_SCALE / represented, 18, 12);
      }
      const functionName = input.model === 'DAMM' ? 'createPool' : 'createDlmmPool';
      const args = input.model === 'DAMM'
        ? [input.tokenA, input.tokenB, 0, input.feePips, 0] as const
        : [input.tokenA, input.tokenB, input.feePips, input.binStepBps, initialActiveBin!] as const;
      const data = encodeFunctionData({ abi: poolFactoryAbi, functionName, args } as never);
      const predictedPool = input.model === 'DAMM'
        ? await client.readContract({ address: deployment.poolFactory, abi: poolFactoryAbi, functionName: 'predictPoolAddress', args: [key, deployment.poolFactory] })
        : await client.readContract({ address: deployment.poolFactory, abi: poolFactoryAbi, functionName: 'predictDlmmPoolAddress', args: [key, deployment.poolFactory, initialActiveBin!] });
      let gas: bigint | undefined;
      if (existingPool === zeroAddress) gas = await client.estimateGas({ account: input.wallet, to: deployment.poolFactory, data, value: 0n });
      return {
        chainId, factory: deployment.poolFactory, poolId, model: input.model,
        token0: { ...token0, chainId, logoUrl: null, category: token0.symbol.toUpperCase().includes('USD') ? 'stablecoin' : 'crypto', executable: true, source: 'chain', isin: null, tradingStatus: null, currentMultiplier: null, candidateEnabled: false, candidateRank: null, candidateQuoteAddress: null },
        token1: { ...token1, chainId, logoUrl: null, category: token1.symbol.toUpperCase().includes('USD') ? 'stablecoin' : 'crypto', executable: true, source: 'chain', isin: null, tradingStatus: null, currentMultiplier: null, candidateEnabled: false, candidateRank: null, candidateQuoteAddress: null },
        feePips: input.feePips, binStepBps: input.binStepBps, initialActiveBin, representedPrice,
        existingPool: existingPool === zeroAddress ? null : existingPool, predictedPool,
        transaction: { chainId, to: deployment.poolFactory, data, value: '0x0', ...(gas ? { gas: toHex(gas) } : {}) },
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      };
    } catch (error) {
      const safeCode = error instanceof Error && /^[A-Z0-9_]+$/.test(error.message)
        ? error.message
        : 'POOL_SIMULATION_FAILED';
      request.log.warn({ code: safeCode }, 'Pool preparation rejected');
      return reply.status(409).send({ error: safeCode });
    }
  });
}
