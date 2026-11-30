import type { FastifyInstance } from 'fastify';
import { encodeFunctionData, erc20Abi, formatUnits, getAddress, keccak256, parseAbi, parseAbiItem, parseUnits, stringToHex, toHex, type Address, type Hex } from 'viem';
import { z } from 'zod';

import type { ApiChainClient } from '../core/chain-client.js';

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
  'function quoteExactInput(bool collateralToOutcome,uint256 amountIn,uint16 maximumBinCrossings) view returns (uint256 amountOut,uint16 binsConsumed)',
  'function quoteExactOutput(bool collateralToOutcome,uint256 amountOut,uint16 maximumBinCrossings) view returns (uint256 amountIn,uint16 binsConsumed)',
  'function sharesOf(uint16,address) view returns (uint256)',
  'function addLiquidityBatch(bytes32 operationId,(uint16 binId,uint256 outcomeAmount,uint256 collateralAmount,uint256 minimumShares)[] additions,uint16 expectedActiveBin,address recipient,uint256 deadline) returns (uint256 totalOutcome,uint256 totalCollateral)',
  'function removeLiquidityBatch(bytes32 operationId,(uint16 binId,uint256 shares,uint256 minimumOutcome,uint256 minimumCollateral)[] removals,uint256 minimumTotalOutcome,uint256 minimumTotalCollateral,address recipient,uint256 deadline) returns (uint256 totalOutcome,uint256 totalCollateral)',
]);
const routerAbi = parseAbi([
  'function buyYes(uint256 collateralAmount,uint256 minimumYesOut,uint16 maximumBinCrossings,address recipient,uint256 deadline) returns (uint256 yesOut)',
  'function sellYes(uint256 yesAmount,uint256 minimumCollateralOut,uint16 maximumBinCrossings,address recipient,uint256 deadline) returns (uint256 collateralOut)',
  'function buyNo(uint256 collateralAmount,uint256 minimumCollateralRefund,uint16 maximumBinCrossings,address recipient,uint256 deadline) returns (uint256 noOut,uint256 collateralRefund)',
  'function sellNo(uint256 noAmount,uint256 maximumCollateralIn,uint256 minimumNetCollateralOut,uint16 maximumBinCrossings,address recipient,uint256 deadline) returns (uint256 collateralIn,uint256 netCollateralOut)',
]);
const vaultAbi = parseAbi([
  'function collateralLocked() view returns (uint256)',
  'function redeem(uint256 yesAmount,uint256 noAmount,address recipient) returns (uint256 collateralAmount)',
]);
const resolverAbi = parseAbi([
  'function committee() view returns (address)',
  'function propose(address marketVault,uint256 payoutYesX18,uint256 payoutNoX18,bytes32 evidenceHash)',
  'function revise(address marketVault,uint256 payoutYesX18,uint256 payoutNoX18,bytes32 evidenceHash)',
  'function dispute(address marketVault,bytes32 noteHash)',
  'function finalize(address marketVault)',
]);
const marketCreated = parseAbiItem(
  'event MarketCreated(uint256 indexed marketId, bytes32 indexed questionHash, string question, bytes32 indexed metadataHash, address vault, address pool, address router, address yesToken, address noToken, uint256 tickX18, uint16 initialActiveBin, uint64 tradingCloseTime, uint64 resolutionDeadline, uint256 collateralCap)'
);

const createMarketRequest = z.object({
  walletAddress: address,
  question: z.string().trim().min(12).max(280),
  symbol: z.string().trim().min(2).max(24).regex(/^[A-Za-z0-9-]+$/),
  metadataHash: bytes32,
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
});
const resolutionRequest = z.object({
  walletAddress: address,
  action: z.enum(['redeem', 'propose', 'revise', 'dispute', 'finalize']),
  outcome: z.enum(['yes', 'no', 'invalid']).optional(),
  evidenceHash: bytes32.optional(),
});

const iso = (seconds: bigint) => new Date(Number(seconds) * 1_000).toISOString();

async function questionMap(client: ApiChainClient, factory: Address, fromBlock: bigint) {
  const logs = await client.getLogs({ address: factory, event: marketCreated, fromBlock, toBlock: 'latest' });
  return new Map(logs.map(log => [log.args.marketId?.toString(), log.args.question ?? 'Prediction market']));
}

async function marketJson(client: ApiChainClient, factory: Address, id: bigint, question: string) {
  const market = await client.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: 'market',
    args: [id],
  });
  const [activeBin, state, collateralLocked] = await Promise.all([
    client.readContract({ address: market.pool, abi: poolAbi, functionName: 'activeBin' }),
    client.readContract({ address: market.pool, abi: poolAbi, functionName: 'marketState' }),
    client.readContract({ address: market.vault, abi: vaultAbi, functionName: 'collateralLocked' }),
  ]);
  const probabilityBps = Number((BigInt(activeBin) * market.tickX18 * 10_000n) / 1_000_000_000_000_000_000n);
  return {
    id: id.toString(),
    question,
    questionHash: market.questionHash,
    metadataHash: market.metadataHash,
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
  };
}

export async function registerPredictionMarketRoutes(
  app: FastifyInstance,
  chainId: number,
  client: ApiChainClient,
  factory: Address | undefined,
  deploymentBlock = 0
) {
  app.get('/v1/markets', async (_request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const [count, questions] = await Promise.all([
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'marketCount' }),
      questionMap(client, factory, BigInt(deploymentBlock)),
    ]);
    const ids = Array.from({ length: Number(count) }, (_, index) => BigInt(index + 1));
    const data = await Promise.all(
      ids.reverse().map(id => marketJson(client, factory, id, questions.get(id.toString()) ?? `Market #${id}`))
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
      factory,
      params.data.id,
      questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`
    );
  });

  app.post('/v1/markets/prepare', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const body = createMarketRequest.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_MARKET_CONFIGURATION' });
    const tradingCloseTime = BigInt(Math.floor(new Date(body.data.tradingCloseTime).getTime() / 1_000));
    const resolutionDeadline = BigInt(Math.floor(new Date(body.data.resolutionDeadline).getTime() / 1_000));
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
    if (body.data.side === 'buyYes') {
      const [out] = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'quoteExactInput', args: [true, amountRaw, maxBins] });
      await approve(collateral, amountRaw);
      data = encodeFunctionData({ abi: routerAbi, functionName: 'buyYes', args: [amountRaw, down(out), maxBins, body.data.walletAddress, deadline] });
    } else if (body.data.side === 'sellYes') {
      const [out] = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'quoteExactInput', args: [false, amountRaw, maxBins] });
      await approve(market.yesToken, amountRaw);
      data = encodeFunctionData({ abi: routerAbi, functionName: 'sellYes', args: [amountRaw, down(out), maxBins, body.data.walletAddress, deadline] });
    } else if (body.data.side === 'buyNo') {
      const [refund] = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'quoteExactInput', args: [false, amountRaw, maxBins] });
      await approve(collateral, amountRaw);
      data = encodeFunctionData({ abi: routerAbi, functionName: 'buyNo', args: [amountRaw, down(refund), maxBins, body.data.walletAddress, deadline] });
    } else {
      const [collateralIn] = await client.readContract({ address: market.pool, abi: poolAbi, functionName: 'quoteExactOutput', args: [true, amountRaw, maxBins] });
      const maximumCollateralIn = up(collateralIn);
      if (maximumCollateralIn >= amountRaw) return reply.status(409).send({ error: 'SELL_NO_HAS_NO_NET_PROCEEDS' });
      await approve(market.noToken, amountRaw);
      await approve(collateral, maximumCollateralIn);
      data = encodeFunctionData({ abi: routerAbi, functionName: 'sellNo', args: [amountRaw, maximumCollateralIn, amountRaw - maximumCollateralIn, maxBins, body.data.walletAddress, deadline] });
    }
    return {
      market,
      side: body.data.side,
      amount: formatUnits(amountRaw, Number(decimals)),
      amountRaw: amountRaw.toString(),
      approvals,
      trade: { chainId, to: market.router, data, value: '0x0' },
      expiresAt: new Date(Number(deadline) * 1_000).toISOString(),
    };
  });

  app.post('/v1/markets/:id/liquidity/prepare', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const body = liquidityRequest.safeParse(request.body);
    if (!params.success || !body.success || body.data.lowerBin > body.data.upperBin || body.data.upperBin - body.data.lowerBin + 1 > 199) {
      return reply.status(400).send({ error: 'INVALID_PREDICTION_LIQUIDITY_RANGE' });
    }
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(client, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`);
    const [collateral, decimals] = await Promise.all([
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateral' }),
      client.readContract({ address: factory, abi: factoryAbi, functionName: 'collateralDecimals' }),
    ]);
    const deadline = BigInt(Math.floor(Date.now() / 1_000) + 5 * 60);
    const operationId = keccak256(stringToHex(`${body.data.walletAddress}:${market.id}:${Date.now()}`));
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
      const additions = Array.from({ length: body.data.upperBin - body.data.lowerBin + 1 }, (_, offset) => {
        const binId = body.data.lowerBin + offset;
        const outcomeAmount = binId >= market.activeBin && outcomeBins ? totalOutcome / BigInt(outcomeBins) : 0n;
        const collateralAmount = binId <= market.activeBin && collateralBins ? totalCollateral / BigInt(collateralBins) : 0n;
        return { binId, outcomeAmount, collateralAmount, minimumShares: 0n };
      }).filter(item => item.outcomeAmount !== 0n || item.collateralAmount !== 0n);
      const approve = async (token: Address, needed: bigint) => {
        if (needed === 0n) return;
        const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [body.data.walletAddress, market.pool] });
        if (allowance < needed) approvals.push({ chainId, to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [market.pool, needed] }), value: '0x0' });
      };
      await approve(market.yesToken, totalOutcome);
      await approve(collateral, totalCollateral);
      data = encodeFunctionData({ abi: poolAbi, functionName: 'addLiquidityBatch', args: [operationId, additions, market.activeBin, body.data.walletAddress, deadline] });
    } else {
      const bins = Array.from({ length: body.data.upperBin - body.data.lowerBin + 1 }, (_, offset) => body.data.lowerBin + offset);
      const balances = await Promise.all(bins.map(binId => client.readContract({ address: market.pool, abi: poolAbi, functionName: 'sharesOf', args: [binId, body.data.walletAddress] })));
      const removals = bins.map((binId, index) => ({ binId, shares: balances[index] ?? 0n, minimumOutcome: 0n, minimumCollateral: 0n })).filter(item => item.shares !== 0n);
      if (!removals.length) return reply.status(409).send({ error: 'NO_LIQUIDITY_IN_RANGE' });
      data = encodeFunctionData({ abi: poolAbi, functionName: 'removeLiquidityBatch', args: [operationId, removals, 0n, 0n, body.data.walletAddress, deadline] });
    }
    return {
      action: body.data.action === 'add' ? 'addLiquidity' : 'removeLiquidity',
      approvals,
      transaction: { chainId, to: market.pool, data, value: '0x0' },
      expiresAt: new Date(Number(deadline) * 1_000).toISOString(),
    };
  });

  app.post('/v1/markets/:id/resolution/prepare', async (request, reply) => {
    if (!factory) return reply.status(503).send({ error: 'PREDICTION_MARKETS_NOT_DEPLOYED' });
    const params = z.object({ id: z.coerce.bigint().positive() }).safeParse(request.params);
    const body = resolutionRequest.safeParse(request.body);
    if (!params.success || !body.success) return reply.status(400).send({ error: 'INVALID_RESOLUTION_ACTION' });
    const questions = await questionMap(client, factory, BigInt(deploymentBlock));
    const market = await marketJson(client, factory, params.data.id, questions.get(params.data.id.toString()) ?? `Market #${params.data.id}`);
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
        if (committee.toLowerCase() !== body.data.walletAddress.toLowerCase()) return reply.status(403).send({ error: 'RESOLUTION_COMMITTEE_REQUIRED' });
        const yes = body.data.outcome === 'yes' ? 1_000_000_000_000_000_000n : body.data.outcome === 'invalid' ? 500_000_000_000_000_000n : 0n;
        const no = 1_000_000_000_000_000_000n - yes;
        data = encodeFunctionData({ abi: resolverAbi, functionName: body.data.action, args: [market.vault, yes, no, body.data.evidenceHash] });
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
}
