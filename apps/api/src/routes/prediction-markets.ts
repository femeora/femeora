import { prisma } from '@fomeora/database';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { encodeFunctionData, erc20Abi, formatUnits, getAddress, keccak256, parseAbi, parseAbiItem, parseUnits, stringToHex, toHex, type Address, type Hex } from 'viem';
import { z } from 'zod';

import { resolveSession, SESSION_COOKIE_NAME } from '../core/auth/session.js';
import type { ApiChainClient } from '../core/chain-client.js';
import { validateCalloutCaption } from '../core/security/anti-phishing.js';

const address = z.string().regex(/^0x[a-fA-F0-9]{40}$/).transform(value => getAddress(value));
const bytes32 = z.string().regex(/^0x[a-fA-F0-9]{64}$/) as z.ZodType<Hex>;

const factoryAbi = parseAbi([
  'function administrator() view returns (address)',
  'function collateral() view returns (address)',
  'function collateralDecimals() view returns (uint8)',
  'function resolver() view returns (address)',
  'function marketCount() view returns (uint256)',
  'function market(uint256 marketId) view returns ((address vault,address yesToken,address noToken,address pool,address router,bytes32 questionHash,bytes32 metadataHash,uint64 tradingCloseTime,uint64 resolutionDeadline,uint64 createdAt,uint16 initialActiveBin,uint256 tickX18,uint256 collateralCap))',
  'function createMarket((string question,string symbol,bytes32 metadataHash,uint256 tickX18,uint16 initialActiveBin,uint64 tradingCloseTime,uint64 resolutionDeadline,uint256 collateralCap,uint16 baseFeeBps,uint16 maxTimeFeeBps,uint64 timeFeeWindow) config) returns (uint256 marketId)',
]);
const poolAbi = parseAbi([
  'function activeBin() view returns (uint16)',
  'function marketState() view returns (uint8)',
  'function currentFeeBps() view returns (uint256)',
  'function quoteExactInput(bool collateralToOutcome,uint256 amountIn,uint16 maximumBinCrossings) view returns (uint256 amountOut,uint16 binsConsumed)',
  'function quoteExactOutput(bool collateralToOutcome,uint256 amountOut,uint16 maximumBinCrossings) view returns (uint256 amountIn,uint16 binsConsumed)',
  'function sharesOf(uint16,address) view returns (uint256)',
  'function binState(uint16 binId) view returns (uint128 outcomeReserve,uint128 collateralReserve,uint256 totalShares,uint256 priceX18)',
  'function addLiquidityBatch(bytes32 operationId,(uint16 binId,uint256 outcomeAmount,uint256 collateralAmount,uint256 minimumShares)[] additions,uint16 expectedActiveBin,address recipient,uint256 deadline) returns (uint256 totalOutcome,uint256 totalCollateral)',
  'function removeLiquidityBatch(bytes32 operationId,(uint16 binId,uint256 shares,uint256 minimumOutcome,uint256 minimumCollateral)[] removals,uint256 minimumTotalOutcome,uint256 minimumTotalCollateral,address recipient,uint256 deadline) returns (uint256 totalOutcome,uint256 totalCollateral)',
  'function removeAndRedeemBatch(bytes32 operationId,(uint16 binId,uint256 shares,uint256 minimumOutcome,uint256 minimumCollateral)[] removals,uint256 minimumTotalOutcome,uint256 minimumTotalCollateral,address recipient,uint256 deadline) returns (uint256 totalOutcome,uint256 totalCollateral,uint256 redeemedCollateral)',
]);
const predictionPositionManagerAbi = parseAbi([
  'function nextPositionId() view returns (uint256)',
  'function createPosition((address pool,(uint16 binId,uint256 outcomeAmount,uint256 collateralAmount,uint256 minimumShares)[] additions,uint16 expectedActiveBin,address recipient,address referrer,uint256 sourcePositionId,uint256 deadline) params) returns (uint256 id)',
  'function closePosition(uint256 id,uint256 minimumOutcome,uint256 minimumCollateral,address recipient,uint256 deadline) returns (uint256 outcome,uint256 collateral)',
  'function closeAndRedeemPosition(uint256 id,uint256 minimumOutcome,uint256 minimumCollateral,address recipient,uint256 deadline) returns (uint256 outcome,uint256 collateral,uint256 redeemed)',
  'function ownerOf(uint256 id) view returns (address)',
  'function positions(uint256 id) view returns (address pool,uint16 lowerBin,uint16 upperBin,address referrer,uint256 sourcePositionId,bool open)',
]);
const predictionPositionCreated = parseAbiItem('event PredictionPositionCreated(uint256 indexed positionId,address indexed owner,address indexed pool,uint16 lowerBin,uint16 upperBin,address referrer,uint256 sourcePositionId)');
const predictionPositionClosed = parseAbiItem('event PredictionPositionClosed(uint256 indexed positionId,uint256 outcomeAmount,uint256 collateralAmount)');
const routerAbi = parseAbi([
  'function buyYes(uint256 collateralAmount,uint256 minimumYesOut,uint16 maximumBinCrossings,address recipient,uint256 deadline) returns (uint256 yesOut)',
  'function sellYes(uint256 yesAmount,uint256 minimumCollateralOut,uint16 maximumBinCrossings,address recipient,uint256 deadline) returns (uint256 collateralOut)',
  'function buyNo(uint256 collateralAmount,uint256 minimumCollateralRefund,uint16 maximumBinCrossings,address recipient,uint256 deadline) returns (uint256 noOut,uint256 collateralRefund)',
  'function sellNo(uint256 noAmount,uint256 maximumCollateralIn,uint256 minimumNetCollateralOut,uint16 maximumBinCrossings,address recipient,uint256 deadline) returns (uint256 collateralIn,uint256 netCollateralOut)',
]);
const vaultAbi = parseAbi([
  'function collateralLocked() view returns (uint256)',
  'function split(uint256 amount,address recipient)',
  'function merge(uint256 amount,address recipient)',
  'function redeem(uint256 yesAmount,uint256 noAmount,address recipient) returns (uint256 collateralAmount)',
  'function fallbackInvalid()',
]);
const resolverAbi = parseAbi([
  'function committee() view returns (address)',
  'function propose(address marketVault,uint256 payoutYesX18,uint256 payoutNoX18,bytes32 evidenceHash)',
  'function revise(address marketVault,uint256 payoutYesX18,uint256 payoutNoX18,bytes32 evidenceHash)',
  'function dispute(address marketVault,bytes32 noteHash)',
  'function finalize(address marketVault)',
  'function proposals(address marketVault) view returns (uint128 payoutYesX18,uint128 payoutNoX18,uint64 challengeEndsAt,uint32 disputeCount,bool revised,bool finalized,bytes32 evidenceHash)',
]);
const safeAbi = parseAbi([
  'function getOwners() view returns (address[])',
  'function getThreshold() view returns (uint256)',
  'function nonce() view returns (uint256)',
  'function approvedHashes(address owner,bytes32 hash) view returns (uint256)',
  'function getTransactionHash(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce) view returns (bytes32)',
  'function approveHash(bytes32 hashToApprove)',
  'function execTransaction(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address payable refundReceiver,bytes signatures) returns (bool success)',
]);
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;
const marketCreated = parseAbiItem(
  'event MarketCreated(uint256 indexed marketId, bytes32 indexed questionHash, string question, bytes32 indexed metadataHash, address vault, address pool, address router, address yesToken, address noToken, uint256 tickX18, uint16 initialActiveBin, uint64 tradingCloseTime, uint64 resolutionDeadline, uint256 collateralCap)'
);
const predictionSwap = parseAbiItem(
  'event Swap(address indexed sender,address indexed recipient,bool collateralToOutcome,uint256 amountIn,uint256 amountOut,uint16 activeBinBefore,uint16 activeBinAfter,uint256 totalFee,uint256 protocolFee,uint16 binsConsumed)'
);

const createMarketRequest = z.object({
  walletAddress: address,
  question: z.string().trim().min(12).max(280),
  symbol: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9-]+$/),
  metadataHash: bytes32,
  resolutionSource: z.string().url().max(2_048).refine(value => value.startsWith('https://')),
  logoUrl: z.string().url().max(2_048).refine(value => value.startsWith('https://')).optional(),
  tickX18: z.string().regex(/^\d+$/),
  initialActiveBin: z.number().int().positive().max(65_535),
  tradingCloseTime: z.string().datetime(),
  resolutionDeadline: z.string().datetime(),
  collateralCapRaw: z.string().regex(/^\d+$/),
  baseFeeBps: z.number().int().min(0).max(1_000),
  maxTimeFeeBps: z.number().int().min(0).max(1_000),
  timeFeeWindowSeconds: z.number().int().positive(),
});
const tradeRequest = z.object({
  walletAddress: address,
  side: z.enum(['buyYes', 'sellYes', 'buyNo', 'sellNo']),
  amount: z.string().regex(/^\d+(?:\.\d+)?$/),
  slippageBps: z.number().int().min(1).max(1_000).default(100),
});
const liquidityRequest = z.object({
  walletAddress: address,
  action: z.enum(['add', 'remove']),
  lowerBin: z.number().int().positive().max(65_535),
  upperBin: z.number().int().positive().max(65_535),
  outcomeAmount: z.string().regex(/^\d+(?:\.\d+)?$/).default('0'),
  collateralAmount: z.string().regex(/^\d+(?:\.\d+)?$/).default('0'),
  positionId: z.string().regex(/^\d+$/).optional(),
  referrer: address.optional(),
  sourcePositionId: z.string().regex(/^\d+$/).optional(),
});
const resolutionRequest = z.object({
  walletAddress: address,
  action: z.enum(['redeem', 'propose', 'revise', 'dispute', 'finalize', 'fallbackInvalid']),
  outcome: z.enum(['yes', 'no', 'invalid']).optional(),
  evidenceHash: bytes32.optional(),
});
const outcomeRequest = z.object({
  walletAddress: address,
  action: z.enum(['split', 'merge']),
  amount: z.string().regex(/^\d+(?:\.\d+)?$/),
});
const predictionCalloutRequest = z.object({ positionId: z.string().regex(/^\d+$/), caption: z.string().trim().max(280).optional(), showSize: z.boolean().default(true) });
const predictionTailRequest = z.object({ walletAddress: address, outcomeAmount: z.string().regex(/^\d+(?:\.\d+)?$/), collateralAmount: z.string().regex(/^\d+(?:\.\d+)?$/) });

async function requirePredictionSession(request: { cookies: Record<string, string | undefined> }, reply: FastifyReply) {
  const session = await resolveSession(request.cookies[SESSION_COOKIE_NAME]);
  if (!session) await reply.status(401).send({ error: 'AUTHENTICATION_REQUIRED' });
  return session;
}

const iso = (seconds: bigint) => new Date(Number(seconds) * 1_000).toISOString();

export function prevalidatedSafeSignatures(owners: readonly Address[]): Hex {
  const payload = [...owners]
    .sort((left, right) => left.toLowerCase().localeCompare(right.toLowerCase()))
    .map(owner => `${owner.slice(2).padStart(64, '0')}${'0'.repeat(64)}01`)
    .join('');
  return `0x${payload}`;
}

export function allocateExact(total: bigint, count: number, index: number): bigint {
  if (count <= 0 || index < 0 || index >= count) return 0n;
  const divisor = BigInt(count);
  return total / divisor + (BigInt(index) < total % divisor ? 1n : 0n);
}

const PREDICTION_MINIMUM_BIN_LIQUIDITY = 1_000n;
const X18 = 1_000_000_000_000_000_000n;

export function predictionLiquidityValue(
  outcomeAmount: bigint,
  collateralAmount: bigint,
  priceX18: bigint,
): bigint {
  return collateralAmount + (outcomeAmount * priceX18) / X18;
}

export function predictionLiquidityMintsShares(input: {
  outcomeAmount: bigint;
  collateralAmount: bigint;
  outcomeReserve: bigint;
  collateralReserve: bigint;
  totalShares: bigint;
  priceX18: bigint;
}): boolean {
  const depositValue = predictionLiquidityValue(
    input.outcomeAmount,
    input.collateralAmount,
    input.priceX18,
  );
  if (input.totalShares === 0n) return depositValue > PREDICTION_MINIMUM_BIN_LIQUIDITY;
  const beforeValue = predictionLiquidityValue(
    input.outcomeReserve,
    input.collateralReserve,
    input.priceX18,
  );
  return beforeValue !== 0n && (depositValue * input.totalShares) / beforeValue !== 0n;
}

type PredictionCandleSource = 'bootstrap' | 'trade' | 'carry';

interface PredictionCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: string;
  trades: number;
  synthetic: boolean;
  source: PredictionCandleSource;
}

const PREDICTION_CANDLE_LIMITS = { '5m': 144, '15m': 96, '1h': 168, '4h': 180 } as const;
const PREDICTION_CANDLE_SECONDS = { '5m': 300, '15m': 900, '1h': 3_600, '4h': 14_400 } as const;

export function predictionReferenceToken(sourceUrl: string): string | null {
  return sourceUrl.match(/0x[a-fA-F0-9]{40}/)?.[0]?.toLowerCase() ?? null;
}

export function fillPredictionCandleGaps(
  input: readonly PredictionCandle[],
  interval: keyof typeof PREDICTION_CANDLE_SECONDS,
  _marketCreatedAt: Date,
  initialProbability: number,
  now = new Date(),
): PredictionCandle[] {
  const seconds = PREDICTION_CANDLE_SECONDS[interval];
  const limit = PREDICTION_CANDLE_LIMITS[interval];
  const current = Math.floor(now.getTime() / 1_000 / seconds) * seconds;
  // Always return the complete display horizon. Buckets before the first real
  // trade are explicitly marked as bootstrap with zero volume, so a young or
  // quiet market remains readable without implying fabricated activity.
  const start = current - (limit - 1) * seconds;
  const byTime = new Map(input.map(candle => [Math.floor(new Date(candle.time).getTime() / 1_000), candle]));
  let close = initialProbability;
  let hasConfirmedTrade = false;
  const output: PredictionCandle[] = [];
  for (let timestamp = start; timestamp <= current; timestamp += seconds) {
    const actual = byTime.get(timestamp);
    if (actual) {
      close = actual.close;
      hasConfirmedTrade = true;
      output.push({ ...actual, synthetic: false, source: 'trade' });
      continue;
    }
    output.push({
      time: new Date(timestamp * 1_000).toISOString(),
      open: close,
      high: close,
      low: close,
      close,
      volume: '0',
      trades: 0,
      synthetic: true,
      source: hasConfirmedTrade ? 'carry' : 'bootstrap',
    });
  }
  return output;
}

async function prepareSafeResolution(
  client: ApiChainClient,
  chainId: number,
  safe: Address,
  wallet: Address,
  target: Address,
  targetData: Hex,
) {
  const [owners, thresholdRaw, nonce] = await Promise.all([
    client.readContract({ address: safe, abi: safeAbi, functionName: 'getOwners' }),
    client.readContract({ address: safe, abi: safeAbi, functionName: 'getThreshold' }),
    client.readContract({ address: safe, abi: safeAbi, functionName: 'nonce' }),
  ]);
  const owner = owners.find(candidate => candidate.toLowerCase() === wallet.toLowerCase());
  if (!owner) throw new Error('RESOLUTION_SAFE_OWNER_REQUIRED');
  const transactionHash = await client.readContract({
    address: safe,
    abi: safeAbi,
    functionName: 'getTransactionHash',
    args: [target, 0n, targetData, 0, 0n, 0n, 0n, ZERO_ADDRESS, ZERO_ADDRESS, nonce],
  });
  const approvalValues = await Promise.all(owners.map(candidate => client.readContract({
    address: safe,
    abi: safeAbi,
    functionName: 'approvedHashes',
    args: [candidate, transactionHash],
  })));
  const approvedOwners = owners.filter((_, index) => approvalValues[index] !== 0n);
  const threshold = Number(thresholdRaw);
  const walletApproved = approvalValues[owners.indexOf(owner)] !== 0n;
  let stage: 'approve' | 'waiting' | 'execute';
  let data: Hex;
  if (!walletApproved) {
    stage = 'approve';
    data = encodeFunctionData({ abi: safeAbi, functionName: 'approveHash', args: [transactionHash] });
  } else if (approvedOwners.length < threshold) {
    stage = 'waiting';
    data = encodeFunctionData({ abi: safeAbi, functionName: 'approveHash', args: [transactionHash] });
  } else {
    stage = 'execute';
    data = encodeFunctionData({
      abi: safeAbi,
      functionName: 'execTransaction',
      args: [target, 0n, targetData, 0, 0n, 0n, 0n, ZERO_ADDRESS, ZERO_ADDRESS, prevalidatedSafeSignatures(approvedOwners.slice(0, threshold))],
    });
  }
  let gas: bigint | undefined;
  if (stage !== 'waiting') gas = await client.estimateGas({ account: wallet, to: safe, data });
  return {
    transaction: { chainId, to: safe, data, value: '0x0' as const, ...(gas ? { gas: toHex((gas * 120n) / 100n) } : {}) },
    governance: { safe, transactionHash, stage, approvals: approvedOwners.length, threshold },
  };
}

async function questionMap(client: ApiChainClient, factory: Address, fromBlock: bigint) {
  const logs = await client.getLogs({ address: factory, event: marketCreated, fromBlock, toBlock: 'latest' });
  return new Map(logs.map(log => [log.args.marketId?.toString(), log.args.question ?? 'Prediction market']));
}

async function marketJson(client: ApiChainClient, chainId: number, factory: Address, id: bigint, question: string) {
  const market = await client.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: 'market',
    args: [id],
  });
  const resolver = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'resolver' });
  const [activeBin, state, collateralLocked, proposal] = await Promise.all([
    client.readContract({ address: market.pool, abi: poolAbi, functionName: 'activeBin' }),
    client.readContract({ address: market.pool, abi: poolAbi, functionName: 'marketState' }),
    client.readContract({ address: market.vault, abi: vaultAbi, functionName: 'collateralLocked' }),
    client.readContract({ address: resolver, abi: resolverAbi, functionName: 'proposals', args: [market.vault] }),
  ]);
  const probabilityBps = Number((BigInt(activeBin) * market.tickX18 * 10_000n) / 1_000_000_000_000_000_000n);
  const metadata = await prisma.predictionMarketMetadata.findUnique({
    where: { chainId_metadataHash: { chainId, metadataHash: market.metadataHash.toLowerCase() } },
    select: { symbol: true, logoUrl: true, resolutionSource: true },
  });
  return {
    id: id.toString(),
    question,
    questionHash: market.questionHash,
    metadataHash: market.metadataHash,
    symbol: metadata?.symbol ?? null,
    logoUrl: metadata?.logoUrl ?? null,
    resolutionSource: metadata?.resolutionSource ?? null,
    vault: market.vault,
    yesToken: market.yesToken,
    noToken: market.noToken,
    pool: market.pool,
    router: market.router,
    state: Number(state) === 2 ? 'resolved' : Number(state) === 1 ? 'closed' : 'trading',
    activeBin: Number(activeBin),
    probabilityBps,
    tickX18: market.tickX18.toString(),
    collateralCapRaw: market.collateralCap.toString(),
    collateralLockedRaw: collateralLocked.toString(),
    tradingCloseTime: iso(market.tradingCloseTime),
    resolutionDeadline: iso(market.resolutionDeadline),
    createdAt: iso(market.createdAt),
    resolution: proposal[2] === 0n ? null : {
      payoutYesX18: proposal[0].toString(),
      payoutNoX18: proposal[1].toString(),
      challengeEndsAt: iso(proposal[2]),
      disputeCount: proposal[3],
      revised: proposal[4],
      finalized: proposal[5],
      evidenceHash: proposal[6],
    },
  };
}

export async function registerPredictionMarketRoutes(
  app: FastifyInstance,
  chainId: number,
  client: ApiChainClient,
  factory: Address | undefined,
  deploymentBlock = 0,
  positionManager?: Address
) {
  app.get('/v1/markets', async (_request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const [count, questions] = await Promise.all([
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'marketCount' }),
      questionMap(client, factory, BigInt(deploymentBlock)),
    ]);
    const ids = Array.from({ length: Number(count) }, (_, index) => BigInt(index + 1));
    const data = await Promise.all(
      ids.reverse().map(id => marketJson(client, chainId, factory, id, questions.get(id.toString()) ?? `Market #${id}`))
    );
    return { data };
  });

  app.get('/v1/markets/:id', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: 'INVALID_MARKET_ID' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    return marketJson(
      client,
      chainId,
      factory,
      params.data.id,
      questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`
    );
  });

  app.get('/v1/markets/:id/accounts/:wallet', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive(), wallet: address }).safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: 'INVALID_MARKET_ACCOUNT' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(client, chainId, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`);
    const [collateral, decimals] = await Promise.all([
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateral' }),
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateralDecimals' }),
    ]);
    const [collateralBalance, yesBalance, noBalance] = await Promise.all([
      client.readContract({ address: collateral, abi: erc20Abi, functionName: 'balanceOf', args: [params.data.wallet] }),
      client.readContract({ address: market.yesToken, abi: erc20Abi, functionName: 'balanceOf', args: [params.data.wallet] }),
      client.readContract({ address: market.noToken, abi: erc20Abi, functionName: 'balanceOf', args: [params.data.wallet] }),
    ]);
    return {
      walletAddress: params.data.wallet,
      collateralBalance: formatUnits(collateralBalance, Number(decimals)),
      yesBalance: formatUnits(yesBalance, Number(decimals)),
      noBalance: formatUnits(noBalance, Number(decimals)),
      collateralBalanceRaw: collateralBalance.toString(),
      yesBalanceRaw: yesBalance.toString(),
      noBalanceRaw: noBalance.toString(),
    };
  });

  app.get('/v1/markets/:id/positions/:wallet', async (request, reply) => {
    if (!factory || !positionManager) return reply.status(503).send({ error: 'PREDICTION_POSITIONS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive(), wallet: address }).safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: 'INVALID_PREDICTION_POSITION_QUERY' });
    const market = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'market', args: [params.data.id] });
    const [created, closed] = await Promise.all([
      client.getLogs({ address: positionManager, event: predictionPositionCreated, args: { owner: params.data.wallet, pool: market.pool }, fromBlock: BigInt(deploymentBlock), toBlock: 'latest' }),
      client.getLogs({ address: positionManager, event: predictionPositionClosed, fromBlock: BigInt(deploymentBlock), toBlock: 'latest' }),
    ]);
    const closedIds = new Set(closed.map(log => log.args.positionId?.toString()));
    const blockIds = [...new Set(created.map(log => log.blockNumber?.toString()).filter((value): value is string => Boolean(value)))];
    const blocks = new Map(await Promise.all(blockIds.map(async value => {
      const block = await client.getBlock({ blockNumber: BigInt(value) });
      return [value, Number(block.timestamp)] as const;
    })));
    return { data: created.map(log => ({
      id: log.args.positionId!.toString(),
      marketId: params.data.id.toString(),
      owner: params.data.wallet,
      pool: market.pool,
      lowerBin: Number(log.args.lowerBin),
      upperBin: Number(log.args.upperBin),
      referrer: log.args.referrer === ZERO_ADDRESS ? null : log.args.referrer,
      sourcePositionId: log.args.sourcePositionId === 0n ? null : log.args.sourcePositionId?.toString(),
      open: !closedIds.has(log.args.positionId?.toString()),
      createdAt: new Date((blocks.get(log.blockNumber!.toString()) ?? 0) * 1_000).toISOString(),
      transactionHash: log.transactionHash,
    })) };
  });

  app.get('/v1/prediction-callouts', async () => {
    const rows = await prisma.predictionCallout.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 50, include: { user: { select: { id: true, handle: true, name: true, avatarUrl: true } }, _count: { select: { tails: true } } } });
    const questions = factory ? await questionMap(client, factory, BigInt(deploymentBlock)) : new Map<string, string>();
    return { data: rows.map(row => ({ id: row.id, marketId: row.marketId.toString(), question: questions.get(row.marketId.toString()) ?? `Market #${row.marketId}`, positionId: row.positionId.toString(), pool: row.pool, caption: row.caption, lowerBin: row.lowerBin, upperBin: row.upperBin, side: row.side, createdAt: row.createdAt.toISOString(), caller: row.user, tails: row._count.tails })) };
  });

  app.post('/v1/markets/:id/prediction-callouts', async (request, reply) => {
    if (!factory || !positionManager) return reply.status(503).send({ error: 'PREDICTION_POSITIONS_NOT_DEPLOYED' });
    const session = await requirePredictionSession(request, reply); if (!session) return;
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const body = predictionCalloutRequest.safeParse(request.body);
    if (!params.success || !body.success || (body.data.caption && !validateCalloutCaption(body.data.caption).isValid)) return reply.status(400).send({ error: 'INVALID_PREDICTION_CALLOUT' });
    const positionId = BigInt(body.data.positionId);
    const [owner, position, market] = await Promise.all([
      client.readContract({ address: positionManager, abi: predictionPositionManagerAbi, functionName: 'ownerOf', args: [positionId] }),
      client.readContract({ address: positionManager, abi: predictionPositionManagerAbi, functionName: 'positions', args: [positionId] }),
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'market', args: [params.data.id] }),
    ]);
    if (!session.user.wallets.some(wallet => wallet.address === owner.toLowerCase())) return reply.status(403).send({ error: 'POSITION_OWNERSHIP_REQUIRED' });
    if (!position[5] || position[0].toLowerCase() !== market.pool.toLowerCase()) return reply.status(409).send({ error: 'SOURCE_POSITION_NOT_OPEN' });
    const side = position[2] < market.initialActiveBin ? 'NO' : position[1] > market.initialActiveBin ? 'YES' : 'TWO_SIDED';
    const created = await prisma.predictionCallout.create({ data: { userId: session.userId, chainId, marketId: params.data.id, positionId, pool: market.pool.toLowerCase(), caption: body.data.caption || null, lowerBin: position[1], upperBin: position[2], side, showSize: body.data.showSize } });
    return reply.status(201).send({ id: created.id });
  });

  app.post('/v1/prediction-callouts/:id/tail/prepare', async (request, reply) => {
    if (!factory || !positionManager) return reply.status(503).send({ error: 'PREDICTION_POSITIONS_NOT_DEPLOYED' });
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params); const body = predictionTailRequest.safeParse(request.body);
    if (!params.success || !body.success) return reply.status(400).send({ error: 'INVALID_PREDICTION_TAIL' });
    const source = await prisma.predictionCallout.findFirst({ where: { id: params.data.id, deletedAt: null } });
    if (!source) return reply.status(404).send({ error: 'PREDICTION_CALLOUT_NOT_FOUND' });
    const [market, referrer, position] = await Promise.all([
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'market', args: [source.marketId] }),
      client.readContract({ address: positionManager, abi: predictionPositionManagerAbi, functionName: 'ownerOf', args: [source.positionId] }),
      client.readContract({ address: positionManager, abi: predictionPositionManagerAbi, functionName: 'positions', args: [source.positionId] }),
    ]);
    if (!position[5]) return reply.status(409).send({ error: 'SOURCE_POSITION_NOT_OPEN' });
    if (referrer.toLowerCase() === body.data.walletAddress.toLowerCase()) return reply.status(409).send({ error: 'SELF_TAIL_NOT_ALLOWED' });
    const decimals = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateralDecimals' });
    const totalOutcome = parseUnits(body.data.outcomeAmount, Number(decimals)); const totalCollateral = parseUnits(body.data.collateralAmount, Number(decimals));
    const outcomeBins = Math.max(0, source.upperBin - Math.max(source.lowerBin, Number(market.initialActiveBin)) + 1);
    const collateralBins = Math.max(0, Math.min(source.upperBin, Number(market.initialActiveBin)) - source.lowerBin + 1);
    let oi=0, ci=0; const additions=Array.from({length:source.upperBin-source.lowerBin+1},(_,offset)=>{const binId=source.lowerBin+offset; return {binId,outcomeAmount:binId>=market.initialActiveBin&&outcomeBins?allocateExact(totalOutcome,outcomeBins,oi++):0n,collateralAmount:binId<=market.initialActiveBin&&collateralBins?allocateExact(totalCollateral,collateralBins,ci++):0n,minimumShares:0n};}).filter(item=>item.outcomeAmount!==0n||item.collateralAmount!==0n);
    if (!additions.length) return reply.status(400).send({ error: 'INVALID_PREDICTION_TAIL_AMOUNTS' });
    const approvals=[]; for (const [token,needed] of [[market.yesToken,totalOutcome],[await client.readContract({address:factory,abi:factoryAbi,functionName:'collateral'}),totalCollateral]] as const) { if(needed===0n)continue; const allowance=await client.readContract({address:token,abi:erc20Abi,functionName:'allowance',args:[body.data.walletAddress,positionManager]}); if(allowance<needed) approvals.push({chainId,to:token,data:encodeFunctionData({abi:erc20Abi,functionName:'approve',args:[positionManager,needed]}),value:'0x0' as const}); }
    const deadline=BigInt(Math.floor(Date.now()/1000)+300); const data=encodeFunctionData({abi:predictionPositionManagerAbi,functionName:'createPosition',args:[{pool:market.pool,additions,expectedActiveBin:market.initialActiveBin,recipient:body.data.walletAddress,referrer,sourcePositionId:source.positionId,deadline}]});
    return { action:'addLiquidity', approvals, transaction:{chainId,to:positionManager,data,value:'0x0'}, expiresAt:new Date(Number(deadline)*1000).toISOString() };
  });

  app.get('/v1/markets/:id/candles', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const query = z.object({ interval: z.enum(['5m', '15m', '1h', '4h']).default('1h') }).safeParse(request.query);
    if (!params.success || !query.success) return reply.status(400).send({ error: 'INVALID_MARKET_CANDLES_QUERY' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const [market, marketConfig] = await Promise.all([
      marketJson(client, chainId, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`),
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'market', args: [params.data.id] }),
    ]);
    const logs = await client.getLogs({ address: market.pool, event: predictionSwap, fromBlock: BigInt(deploymentBlock), toBlock: 'latest' });
    const blockNumbers = [...new Set(logs.map(log => log.blockNumber?.toString()).filter((value): value is string => Boolean(value)))];
    const blocks = await Promise.all(blockNumbers.map(async value => {
      const block = await client.getBlock({ blockNumber: BigInt(value) });
      return [value, Number(block.timestamp)] as const;
    }));
    const timestamps = new Map(blocks);
    const seconds = PREDICTION_CANDLE_SECONDS[query.data.interval];
    const buckets = new Map<number, { open: number; high: number; low: number; close: number; volume: bigint; trades: number }>();
    for (const log of logs) {
      const timestamp = log.blockNumber === null ? undefined : timestamps.get(log.blockNumber.toString());
      if (timestamp === undefined || log.args.activeBinAfter === undefined || log.args.amountIn === undefined) continue;
      const bucket = Math.floor(timestamp / seconds) * seconds;
      const priceX18 = BigInt(log.args.activeBinAfter) * BigInt(market.tickX18);
      const probability = Number((priceX18 * 10_000n) / 1_000_000_000_000_000_000n) / 100;
      const quoteVolume = log.args.collateralToOutcome === false
        ? (log.args.amountIn * priceX18) / 1_000_000_000_000_000_000n
        : log.args.amountIn;
      const existing = buckets.get(bucket);
      if (existing) {
        existing.high = Math.max(existing.high, probability);
        existing.low = Math.min(existing.low, probability);
        existing.close = probability;
        existing.volume += quoteVolume;
        existing.trades += 1;
      } else {
        buckets.set(bucket, { open: probability, high: probability, low: probability, close: probability, volume: quoteVolume, trades: 1 });
      }
    }
    const decimals = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateralDecimals' });
    const actualCandles: PredictionCandle[] = [...buckets.entries()].sort(([a], [b]) => a - b).map(([time, candle]) => ({
      time: new Date(time * 1_000).toISOString(),
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: formatUnits(candle.volume, Number(decimals)),
      trades: candle.trades,
      synthetic: false,
      source: 'trade',
    }));
    const initialPrice = Number(
      (BigInt(marketConfig.initialActiveBin) * BigInt(market.tickX18) * 10_000n)
      / 1_000_000_000_000_000_000n,
    ) / 100;
    return {
      data: fillPredictionCandleGaps(
        actualCandles,
        query.data.interval,
        new Date(market.createdAt),
        initialPrice,
      ),
    };
  });

  app.get('/v1/markets/:id/depth', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: 'INVALID_MARKET_ID' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(client, chainId, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`);
    const maximumBin = Number(1_000_000_000_000_000_000n / BigInt(market.tickX18)) - 1;
    const from = Math.max(1, market.activeBin - 16);
    const to = Math.min(maximumBin, market.activeBin + 16);
    const bins = await Promise.all(Array.from({ length: to - from + 1 }, (_, offset) => from + offset).map(async binId => {
      const state = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'binState', args: [binId] });
      return { binId, outcome: state[0], collateral: state[1] };
    }));
    const decimals = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateralDecimals' });
    return { data: bins.filter(bin => bin.outcome !== 0n || bin.collateral !== 0n).map(bin => ({
      binId: bin.binId,
      probability: Number((BigInt(bin.binId) * BigInt(market.tickX18) * 10_000n) / 1_000_000_000_000_000_000n) / 100,
      yesRaw: bin.outcome.toString(),
      collateralRaw: bin.collateral.toString(),
      yes: formatUnits(bin.outcome, Number(decimals)),
      collateral: formatUnits(bin.collateral, Number(decimals)),
    })) };
  });

  app.get('/v1/markets/:id/reference-candles', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const query = z.object({ interval: z.enum(['5m', '15m', '1h', '4h']).default('1h') }).safeParse(request.query);
    if (!params.success || !query.success) return reply.status(400).send({ error: 'INVALID_MARKET_REFERENCE_QUERY' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(client, chainId, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`);
    const token = market.resolutionSource ? predictionReferenceToken(market.resolutionSource) : null;
    if (!token || !market.resolutionSource) return reply.status(404).send({ error: 'PREDICTION_REFERENCE_TOKEN_UNAVAILABLE' });
    const pool = await prisma.pool.findFirst({
      where: {
        chainId,
        canonical: true,
        visible: true,
        OR: [{ tokenX: token }, { tokenY: token }],
        referenceCandles: { some: { interval: query.data.interval } },
      },
      orderBy: { createdBlock: 'desc' },
      select: { id: true },
    });
    if (!pool) return reply.status(404).send({ error: 'PREDICTION_REFERENCE_HISTORY_UNAVAILABLE' });
    const [candles, asset] = await Promise.all([
      prisma.referenceCandle.findMany({
        where: { poolId: pool.id, interval: query.data.interval },
        orderBy: { bucketStart: 'desc' },
        take: PREDICTION_CANDLE_LIMITS[query.data.interval],
      }),
      prisma.assetCatalog.findUnique({
        where: { chainId_address: { chainId, address: token } },
        select: { symbol: true, decimals: true, totalSupplyRaw: true },
      }),
    ]);
    if (!candles.length) return reply.status(404).send({ error: 'PREDICTION_REFERENCE_HISTORY_UNAVAILABLE' });
    const wantsMarketCap = /market\s*cap|mcap|fdv/i.test(market.question);
    let marketCap = wantsMarketCap && asset?.totalSupplyRaw !== null && asset?.totalSupplyRaw !== undefined;
    let supply = marketCap && asset?.totalSupplyRaw
      ? Number(asset.totalSupplyRaw.toString()) / (10 ** asset.decimals)
      : 1;
    if (wantsMarketCap && !marketCap) {
      try {
        const [totalSupply, decimals] = await Promise.all([
          client.readContract({ address: getAddress(token), abi: erc20Abi, functionName: 'totalSupply' }),
          client.readContract({ address: getAddress(token), abi: erc20Abi, functionName: 'decimals' }),
        ]);
        supply = Number(formatUnits(totalSupply, decimals));
        marketCap = Number.isFinite(supply) && supply > 0;
      } catch {
        marketCap = false;
      }
    }
    const scale = (value: { toString(): string }) => (Number(value.toString()) * supply).toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 18 });
    const latest = candles[0]!;
    return {
      token,
      symbol: asset?.symbol ?? market.symbol ?? 'TOKEN',
      metric: marketCap ? 'marketCap' as const : 'price' as const,
      sourceUrl: market.resolutionSource,
      sourceType: latest.sourceType as 'CHAINLINK' | 'GECKOTERMINAL',
      stale: latest.stale,
      data: candles.reverse().map(candle => ({
        time: candle.bucketStart.toISOString(),
        open: scale(candle.open),
        high: scale(candle.high),
        low: scale(candle.low),
        close: scale(candle.close),
      })),
    };
  });

  app.post('/v1/markets/prepare', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const body = createMarketRequest.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_MARKET_CONFIGURATION' });
    const tradingCloseTime = BigInt(Math.floor(new Date(body.data.tradingCloseTime).getTime() / 1_000));
    const resolutionDeadline = BigInt(Math.floor(new Date(body.data.resolutionDeadline).getTime() / 1_000));
    const now = BigInt(Math.floor(Date.now() / 1_000));
    if (tradingCloseTime <= now || resolutionDeadline <= tradingCloseTime) {
      return reply.status(400).send({ error: 'INVALID_MARKET_TIMING' });
    }
    const canonicalMetadata = JSON.stringify({
      question: body.data.question,
      symbol: body.data.symbol,
      source: body.data.resolutionSource,
      logoUrl: body.data.logoUrl ?? null,
    });
    const expectedMetadataHash = keccak256(stringToHex(canonicalMetadata));
    if (expectedMetadataHash.toLowerCase() !== body.data.metadataHash.toLowerCase()) {
      return reply.status(400).send({ error: 'INVALID_MARKET_METADATA_HASH' });
    }
    const data = encodeFunctionData({
      abi: factoryAbi,
      functionName: 'createMarket',
      args: [{
        question: body.data.question,
        symbol: body.data.symbol,
        metadataHash: body.data.metadataHash,
        tickX18: BigInt(body.data.tickX18),
        initialActiveBin: body.data.initialActiveBin,
        tradingCloseTime,
        resolutionDeadline,
        collateralCap: BigInt(body.data.collateralCapRaw),
        baseFeeBps: body.data.baseFeeBps,
        maxTimeFeeBps: body.data.maxTimeFeeBps,
        timeFeeWindow: BigInt(body.data.timeFeeWindowSeconds),
      }],
    });
    const gas = await client.estimateGas({ account: body.data.walletAddress, to: factory, data });
    await prisma.predictionMarketMetadata.upsert({
      where: {
        chainId_metadataHash: {
          chainId,
          metadataHash: body.data.metadataHash.toLowerCase(),
        },
      },
      create: {
        chainId,
        metadataHash: body.data.metadataHash.toLowerCase(),
        creatorWallet: body.data.walletAddress.toLowerCase(),
        question: body.data.question,
        symbol: body.data.symbol,
        resolutionSource: body.data.resolutionSource,
        logoUrl: body.data.logoUrl ?? null,
      },
      update: {
        creatorWallet: body.data.walletAddress.toLowerCase(),
        question: body.data.question,
        symbol: body.data.symbol,
        resolutionSource: body.data.resolutionSource,
        logoUrl: body.data.logoUrl ?? null,
      },
    });
    return {
      transaction: { chainId, to: factory, data, value: '0x0', gas: toHex((gas * 120n) / 100n) },
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
  });

  app.post('/v1/markets/:id/trades/prepare', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const body = tradeRequest.safeParse(request.body);
    if (!params.success || !body.success) return reply.status(400).send({ error: 'INVALID_PREDICTION_TRADE' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(
      client,
      chainId,
      factory,
      params.data.id,
      questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`
    );
    if (market.state !== 'trading') return reply.status(409).send({ error: 'MARKET_NOT_TRADING' });
    const [collateral, decimals] = await Promise.all([
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateral' }),
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateralDecimals' }),
    ]);
    const amountRaw = parseUnits(body.data.amount, Number(decimals));
    if (amountRaw === 0n) return reply.status(400).send({ error: 'INVALID_PREDICTION_TRADE' });
    const maxBins = 199;
    const deadline = BigInt(Math.floor(Date.now() / 1_000) + 5 * 60);
    const down = (value: bigint) => (value * BigInt(10_000 - body.data.slippageBps)) / 10_000n;
    const up = (value: bigint) => (value * BigInt(10_000 + body.data.slippageBps) + 9_999n) / 10_000n;
    const approvals: Array<{ chainId: number; to: Address; data: Hex; value: '0x0' }> = [];
    const feeBps = Number(await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'currentFeeBps' }));
    const approve = async (token: Address, needed: bigint) => {
      const allowance = await client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [body.data.walletAddress, market.router],
      });
      if (allowance < needed) approvals.push({
        chainId,
        to: token,
        data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [market.router, needed] }),
        value: '0x0',
      });
    };
    let data: Hex;
    let estimatedOutputRaw: bigint;
    let minimumOutputRaw: bigint;
    let binsConsumed: number;
    if (body.data.side === 'buyYes') {
      const [out, bins] = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'quoteExactInput', args: [true, amountRaw, maxBins] });
      estimatedOutputRaw = out; minimumOutputRaw = down(out); binsConsumed = bins;
      await approve(collateral, amountRaw);
      data = encodeFunctionData({ abi: routerAbi, functionName: 'buyYes', args: [amountRaw, minimumOutputRaw, maxBins, body.data.walletAddress, deadline] });
    } else if (body.data.side === 'sellYes') {
      const [out, bins] = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'quoteExactInput', args: [false, amountRaw, maxBins] });
      estimatedOutputRaw = out; minimumOutputRaw = down(out); binsConsumed = bins;
      await approve(market.yesToken, amountRaw);
      data = encodeFunctionData({ abi: routerAbi, functionName: 'sellYes', args: [amountRaw, minimumOutputRaw, maxBins, body.data.walletAddress, deadline] });
    } else if (body.data.side === 'buyNo') {
      const [refund, bins] = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'quoteExactInput', args: [false, amountRaw, maxBins] });
      estimatedOutputRaw = amountRaw; minimumOutputRaw = amountRaw; binsConsumed = bins;
      await approve(collateral, amountRaw);
      data = encodeFunctionData({ abi: routerAbi, functionName: 'buyNo', args: [amountRaw, down(refund), maxBins, body.data.walletAddress, deadline] });
    } else {
      const [collateralIn, bins] = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'quoteExactOutput', args: [true, amountRaw, maxBins] });
      const maximumCollateralIn = up(collateralIn);
      if (maximumCollateralIn >= amountRaw) return reply.status(409).send({ error: 'SELL_NO_HAS_NO_NET_PROCEEDS' });
      estimatedOutputRaw = amountRaw - collateralIn; minimumOutputRaw = amountRaw - maximumCollateralIn; binsConsumed = bins;
      await approve(market.noToken, amountRaw);
      await approve(collateral, maximumCollateralIn);
      data = encodeFunctionData({ abi: routerAbi, functionName: 'sellNo', args: [amountRaw, maximumCollateralIn, amountRaw - maximumCollateralIn, maxBins, body.data.walletAddress, deadline] });
    }
    return {
      market,
      side: body.data.side,
      amount: formatUnits(amountRaw, Number(decimals)),
      amountRaw: amountRaw.toString(),
      quote: {
        estimatedOutput: formatUnits(estimatedOutputRaw, Number(decimals)),
        estimatedOutputRaw: estimatedOutputRaw.toString(),
        minimumOutput: formatUnits(minimumOutputRaw, Number(decimals)),
        minimumOutputRaw: minimumOutputRaw.toString(),
        feeBps,
        binsConsumed,
        slippageBps: body.data.slippageBps,
      },
      approvals,
      trade: { chainId, to: market.router, data, value: '0x0' },
      expiresAt: new Date(Number(deadline) * 1_000).toISOString(),
    };
  });

  app.post('/v1/markets/:id/liquidity/prepare', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    if (!positionManager) return reply.status(503).send({ error: 'PREDICTION_POSITION_MANAGER_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const body = liquidityRequest.safeParse(request.body);
    if (!params.success || !body.success || body.data.lowerBin > body.data.upperBin || body.data.upperBin - body.data.lowerBin + 1 > 199) {
      return reply.status(400).send({ error: 'INVALID_PREDICTION_LIQUIDITY_RANGE' });
    }
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(client, chainId, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`);
    const [collateral, decimals] = await Promise.all([
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateral' }),
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateralDecimals' }),
    ]);
    const deadline = BigInt(Math.floor(Date.now() / 1_000) + 5 * 60);
    const approvals: Array<{ chainId: number; to: Address; data: Hex; value: '0x0' }> = [];
    let data: Hex;
    if (body.data.action === 'add') {
      if (market.state !== 'trading') return reply.status(409).send({ error: 'MARKET_NOT_TRADING' });
      const totalOutcome = parseUnits(body.data.outcomeAmount, Number(decimals));
      const totalCollateral = parseUnits(body.data.collateralAmount, Number(decimals));
      const outcomeBins = Math.max(0, body.data.upperBin - Math.max(body.data.lowerBin, market.activeBin) + 1);
      const collateralBins = Math.max(0, Math.min(body.data.upperBin, market.activeBin) - body.data.lowerBin + 1);
      if ((outcomeBins === 0 && totalOutcome !== 0n) || (collateralBins === 0 && totalCollateral !== 0n) || (totalOutcome === 0n && totalCollateral === 0n)) {
        return reply.status(400).send({ error: 'LIQUIDITY_AMOUNTS_DO_NOT_MATCH_RANGE' });
      }
      let outcomeIndex = 0;
      let collateralIndex = 0;
      const additions = Array.from({ length: body.data.upperBin - body.data.lowerBin + 1 }, (_, offset) => {
        const binId = body.data.lowerBin + offset;
        const outcomeAmount = binId >= market.activeBin && outcomeBins
          ? allocateExact(totalOutcome, outcomeBins, outcomeIndex++)
          : 0n;
        const collateralAmount = binId <= market.activeBin && collateralBins
          ? allocateExact(totalCollateral, collateralBins, collateralIndex++)
          : 0n;
        return { binId, outcomeAmount, collateralAmount, minimumShares: 0n };
      }).filter(item => item.outcomeAmount !== 0n || item.collateralAmount !== 0n);
      const binStates = await Promise.all(additions.map(item => client.readContract({
        address: market.pool,
        abi: poolAbi,
        functionName: 'binState',
        args: [item.binId],
      })));
      const undersizedIndex = additions.findIndex((item, index) => {
        const state = binStates[index]!;
        return !predictionLiquidityMintsShares({
          outcomeAmount: item.outcomeAmount,
          collateralAmount: item.collateralAmount,
          outcomeReserve: state[0],
          collateralReserve: state[1],
          totalShares: state[2],
          priceX18: state[3],
        });
      });
      if (undersizedIndex !== -1) {
        return reply.status(400).send({
          error: 'PREDICTION_LIQUIDITY_PER_BIN_TOO_SMALL',
          binId: additions[undersizedIndex]!.binId,
        });
      }
      const approve = async (token: Address, needed: bigint) => {
        if (needed === 0n) return;
        const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [body.data.walletAddress, positionManager] });
        if (allowance < needed) approvals.push({ chainId, to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [positionManager, needed] }), value: '0x0' });
      };
      await approve(market.yesToken, totalOutcome);
      await approve(collateral, totalCollateral);
      data = encodeFunctionData({ abi: predictionPositionManagerAbi, functionName: 'createPosition', args: [{ pool: market.pool, additions, expectedActiveBin: market.activeBin, recipient: body.data.walletAddress, referrer: body.data.referrer ?? ZERO_ADDRESS, sourcePositionId: BigInt(body.data.sourcePositionId ?? '0'), deadline }] });
    } else {
      if (!body.data.positionId) return reply.status(400).send({ error: 'PREDICTION_POSITION_ID_REQUIRED' });
      data = encodeFunctionData({
        abi: predictionPositionManagerAbi,
        functionName: market.state === 'resolved' ? 'closeAndRedeemPosition' : 'closePosition',
        args: [BigInt(body.data.positionId), 0n, 0n, body.data.walletAddress, deadline],
      });
    }
    return {
      action: body.data.action === 'add'
        ? 'addLiquidity'
        : market.state === 'resolved'
          ? 'removeAndRedeem'
          : 'removeLiquidity',
      approvals,
      transaction: { chainId, to: positionManager, data, value: '0x0' },
      expiresAt: new Date(Number(deadline) * 1_000).toISOString(),
    };
  });

  app.post('/v1/markets/:id/resolution/prepare', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const body = resolutionRequest.safeParse(request.body);
    if (!params.success || !body.success) return reply.status(400).send({ error: 'INVALID_RESOLUTION_ACTION' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(client, chainId, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`);
    let to: Address;
    let data: Hex;
    if (body.data.action === 'redeem') {
      if (market.state !== 'resolved') return reply.status(409).send({ error: 'MARKET_NOT_RESOLVED' });
      const [yesAmount, noAmount] = await Promise.all([
        client.readContract({ address: market.yesToken, abi: erc20Abi, functionName: 'balanceOf', args: [body.data.walletAddress] }),
        client.readContract({ address: market.noToken, abi: erc20Abi, functionName: 'balanceOf', args: [body.data.walletAddress] }),
      ]);
      if (yesAmount === 0n && noAmount === 0n) return reply.status(409).send({ error: 'NO_OUTCOME_TOKENS_TO_REDEEM' });
      to = market.vault;
      data = encodeFunctionData({ abi: vaultAbi, functionName: 'redeem', args: [yesAmount, noAmount, body.data.walletAddress] });
    } else if (body.data.action === 'fallbackInvalid') {
      to = market.vault;
      data = encodeFunctionData({ abi: vaultAbi, functionName: 'fallbackInvalid' });
    } else {
      const resolver = await client.readContract({ address: factory, abi: factoryAbi, functionName: 'resolver' });
      to = resolver;
      if (body.data.action === 'dispute') {
        if (!body.data.evidenceHash) return reply.status(400).send({ error: 'DISPUTE_NOTE_REQUIRED' });
        data = encodeFunctionData({ abi: resolverAbi, functionName: 'dispute', args: [market.vault, body.data.evidenceHash] });
      } else if (body.data.action === 'finalize') {
        data = encodeFunctionData({ abi: resolverAbi, functionName: 'finalize', args: [market.vault] });
      } else {
        if (!body.data.outcome || !body.data.evidenceHash) return reply.status(400).send({ error: 'RESOLUTION_EVIDENCE_REQUIRED' });
        const committee = await client.readContract({ address: resolver, abi: resolverAbi, functionName: 'committee' });
        const yes = body.data.outcome === 'yes' ? 1_000_000_000_000_000_000n : body.data.outcome === 'invalid' ? 500_000_000_000_000_000n : 0n;
        const no = 1_000_000_000_000_000_000n - yes;
        data = encodeFunctionData({ abi: resolverAbi, functionName: body.data.action, args: [market.vault, yes, no, body.data.evidenceHash] });
        if (committee.toLowerCase() !== body.data.walletAddress.toLowerCase()) {
          try {
            const prepared = await prepareSafeResolution(client, chainId, committee, body.data.walletAddress, resolver, data);
            return {
              action: body.data.action,
              approvals: [],
              ...prepared,
              expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            };
          } catch (cause) {
            if (cause instanceof Error && cause.message === 'RESOLUTION_SAFE_OWNER_REQUIRED') {
              return reply.status(403).send({ error: cause.message });
            }
            throw cause;
          }
        }
      }
    }
    const gas = await client.estimateGas({ account: body.data.walletAddress, to, data });
    return {
      action: body.data.action,
      approvals: [],
      transaction: { chainId, to, data, value: '0x0', gas: toHex((gas * 120n) / 100n) },
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
  });

  app.post('/v1/markets/:id/outcomes/prepare', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const body = outcomeRequest.safeParse(request.body);
    if (!params.success || !body.success) return reply.status(400).send({ error: 'INVALID_OUTCOME_ACTION' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(client, chainId, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`);
    const [collateral, decimals] = await Promise.all([
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateral' }),
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateralDecimals' }),
    ]);
    const amountRaw = parseUnits(body.data.amount, Number(decimals));
    if (amountRaw === 0n) return reply.status(400).send({ error: 'INVALID_OUTCOME_AMOUNT' });
    const approvals: Array<{ chainId: number; to: Address; data: Hex; value: '0x0' }> = [];
    if (body.data.action === 'split') {
      if (market.state === 'resolved') return reply.status(409).send({ error: 'MARKET_ALREADY_RESOLVED' });
      const allowance = await client.readContract({ address: collateral, abi: erc20Abi, functionName: 'allowance', args: [body.data.walletAddress, market.vault] });
      if (allowance < amountRaw) approvals.push({ chainId, to: collateral, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [market.vault, amountRaw] }), value: '0x0' });
    } else {
      const [yesBalance, noBalance] = await Promise.all([
        client.readContract({ address: market.yesToken, abi: erc20Abi, functionName: 'balanceOf', args: [body.data.walletAddress] }),
        client.readContract({ address: market.noToken, abi: erc20Abi, functionName: 'balanceOf', args: [body.data.walletAddress] }),
      ]);
      if (yesBalance < amountRaw || noBalance < amountRaw) return reply.status(409).send({ error: 'INSUFFICIENT_COMPLETE_SETS' });
    }
    const data = encodeFunctionData({ abi: vaultAbi, functionName: body.data.action, args: [amountRaw, body.data.walletAddress] });
    return {
      action: body.data.action,
      approvals,
      transaction: { chainId, to: market.vault, data, value: '0x0' },
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
  });
}
