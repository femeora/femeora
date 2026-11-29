import {
  dammPoolAbi,
  dlmmPoolV2Abi,
  feeSplitterAbi,
  getFomeoraDeployment,
  positionManagerV2Abi,
} from '@fomeora/contracts-sdk';
import { prisma } from '@fomeora/database';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  encodeFunctionData,
  parseAbi,
  parseUnits,
  toHex,
  type Address,
  type ContractFunctionParameters,
  type Hex,
} from 'viem';
import { z } from 'zod';

import { resolveSession, SESSION_COOKIE_NAME } from '../core/auth/session.js';
import { visibleCalloutWhere } from '../core/callouts/view.js';
import type { ApiChainClient } from '../core/chain-client.js';
import {
  allocateRangeAmounts,
  MAX_POSITION_BINS,
  minimumShares,
  type PositionShape,
} from '../core/positions/allocation.js';

const addressSchema = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/)
  .transform(value => value.toLowerCase() as Address);
const paramsSchema = z.object({ id: z.string().uuid() });
const bodySchema = z.object({
  mode: z.enum(['same_range', 'same_shape_now']),
  walletAddress: addressSchema,
  intentId: z.string().uuid(),
  amountX: z
    .string()
    .regex(/^\d+(?:\.\d+)?$/)
    .max(80),
  amountY: z
    .string()
    .regex(/^\d+(?:\.\d+)?$/)
    .max(80),
  slippageBps: z.number().int().min(1).max(1_000).default(50),
});
const rewardClaimBodySchema = z.object({ walletAddress: addressSchema });
const erc20Abi = parseAbi([
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);
const DEADLINE_SECONDS = 10 * 60;
const Q128 = 1n << 128n;

class TailPrepareError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(code);
  }
}

async function safeBlock(chainId: number): Promise<bigint> {
  const [health, cursor] = await Promise.all([
    prisma.indexerHealth.findUnique({ where: { chainId } }),
    prisma.chainCursor.findUnique({ where: { chainId } }),
  ]);
  const freshnessWindowMs = 5 * 60_000;
  if (health?.lastSuccessAt && Date.now() - health.lastSuccessAt.getTime() <= freshnessWindowMs) {
    return health.safeBlock;
  }
  // A large catch-up cycle can keep the health summary stale even though every
  // processed batch advances a canonical, hash-verified cursor. Keep tail and
  // reward preparation available while that cursor is actively advancing.
  if (
    cursor?.lastProcessedBlock !== null &&
    cursor?.lastProcessedBlock !== undefined &&
    cursor.lastProcessedHash &&
    Date.now() - cursor.updatedAt.getTime() <= freshnessWindowMs
  ) {
    return cursor.lastProcessedBlock;
  }
  throw new TailPrepareError(503, 'INDEXER_NOT_READY');
}

function centeredRange(lowerBin: number, upperBin: number, activeBin: number) {
  const width = upperBin - lowerBin;
  let lower = activeBin - Math.floor(width / 2);
  let upper = lower + width;
  if (lower < -10_000) {
    lower = -10_000;
    upper = lower + width;
  }
  if (upper > 10_000) {
    upper = 10_000;
    lower = upper - width;
  }
  return { lower, upper };
}

function shapeName(shape: number): PositionShape {
  if (shape === 0) return 'spot';
  if (shape === 1) return 'curve';
  if (shape === 2) return 'bid-ask';
  throw new TailPrepareError(409, 'CUSTOM_SHAPE_UNSUPPORTED');
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof TailPrepareError)
    return reply.status(error.status).send({ error: error.code });
  if (error instanceof RangeError) return reply.status(400).send({ error: error.message });
  return reply.status(500).send({ error: 'TAIL_PREPARATION_FAILED' });
}

export async function registerTailPrepareRoutes(
  app: FastifyInstance,
  chainId: number,
  client: ApiChainClient,
  blockProvider: (chainId: number) => Promise<bigint> = safeBlock
) {
  app.get(
    '/v1/callouts/:id/tail-rewards/pending',
    { config: { rateLimit: { max: 60, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      if (!params.success) return reply.status(400).send({ error: 'INVALID_CALLOUT' });
      try {
        const source = await prisma.callout.findFirst({
          where: { id: params.data.id, chainId, ...visibleCalloutWhere },
          select: {
            positionId: true,
            pool: {
              select: {
                address: true,
                type: true,
                tokenX: true,
                tokenY: true,
                tokenXDecimals: true,
                tokenYDecimals: true,
              },
            },
            tails: { select: { positionId: true }, orderBy: { createdAt: 'asc' } },
            _count: { select: { tails: true } },
          },
        });
        if (!source) throw new TailPrepareError(404, 'CALLOUT_NOT_FOUND');

        const blockNumber = await blockProvider(chainId);
        const deployment = getFomeoraDeployment(chainId);
        const splitter = deployment.feeSplitter as Address;
        const manager = deployment.positionManagerV2 as Address;
        const rewardBps = await client.readContract({
          address: splitter,
          abi: feeSplitterAbi,
          functionName: 'tailRewardBps',
          blockNumber,
        });
        const assets = await prisma.assetCatalog.findMany({
          where: { chainId, address: { in: [source.pool.tokenX, source.pool.tokenY] } },
          select: { address: true, symbol: true, decimals: true },
        });
        const assetsByAddress = new Map(assets.map(asset => [asset.address.toLowerCase(), asset]));
        const tokenMeta = [
          {
            address: source.pool.tokenX.toLowerCase() as Address,
            symbol: assetsByAddress.get(source.pool.tokenX.toLowerCase())?.symbol ?? 'Token X',
            decimals:
              source.pool.tokenXDecimals ??
              assetsByAddress.get(source.pool.tokenX.toLowerCase())?.decimals ??
              18,
          },
          {
            address: source.pool.tokenY.toLowerCase() as Address,
            symbol: assetsByAddress.get(source.pool.tokenY.toLowerCase())?.symbol ?? 'Token Y',
            decimals:
              source.pool.tokenYDecimals ??
              assetsByAddress.get(source.pool.tokenY.toLowerCase())?.decimals ??
              18,
          },
        ] as const;

        if (source.pool.type !== 'DLMM' || source.tails.length === 0) {
          return {
            calloutId: params.data.id,
            sourcePositionId: source.positionId.toString(),
            tailers: source._count.tails,
            rewardBps: Number(rewardBps),
            blockNumber: blockNumber.toString(),
            supported: source.pool.type === 'DLMM',
            tokens: tokenMeta.map(token => ({
              ...token,
              pendingBasisRaw: '0',
              pendingRewardRaw: '0',
            })),
            tails: [],
          };
        }

        const positions = await prisma.position.findMany({
          where: {
            chainId,
            id: { in: source.tails.map(tail => tail.positionId) },
            canonical: true,
          },
          select: {
            id: true,
            bins: { select: { binId: true, shares: true }, orderBy: { binId: 'asc' } },
          },
        });
        const positionById = new Map(positions.map(position => [position.id.toString(), position]));
        const poolAddress = source.pool.address as Address;
        const rows = await Promise.all(
          source.tails.map(async tail => {
            const position = positionById.get(tail.positionId.toString());
            if (!position) return null;
            const contracts: ContractFunctionParameters[] = [
              {
                address: manager,
                abi: positionManagerV2Abi,
                functionName: 'tailProtocolFeesOwed0',
                args: [tail.positionId],
              },
              {
                address: manager,
                abi: positionManagerV2Abi,
                functionName: 'tailProtocolFeesOwed1',
                args: [tail.positionId],
              },
              {
                address: splitter,
                abi: feeSplitterAbi,
                functionName: 'claimedProtocolBasis0',
                args: [tail.positionId],
              },
              {
                address: splitter,
                abi: feeSplitterAbi,
                functionName: 'claimedProtocolBasis1',
                args: [tail.positionId],
              },
            ];
            for (const bin of position.bins) {
              contracts.push(
                {
                  address: poolAddress,
                  abi: dlmmPoolV2Abi,
                  functionName: 'protocolFeeGrowth0X128',
                  args: [bin.binId],
                },
                {
                  address: poolAddress,
                  abi: dlmmPoolV2Abi,
                  functionName: 'protocolFeeGrowth1X128',
                  args: [bin.binId],
                },
                {
                  address: manager,
                  abi: positionManagerV2Abi,
                  functionName: 'protocolFeeGrowth0Last',
                  args: [tail.positionId, bin.binId],
                },
                {
                  address: manager,
                  abi: positionManagerV2Abi,
                  functionName: 'protocolFeeGrowth1Last',
                  args: [tail.positionId, bin.binId],
                }
              );
            }
            const values = (await client.multicall({
              contracts,
              allowFailure: false,
              blockNumber,
            })) as readonly bigint[];
            let cumulative0 = values[0] ?? 0n;
            let cumulative1 = values[1] ?? 0n;
            const claimed0 = values[2] ?? 0n;
            const claimed1 = values[3] ?? 0n;
            position.bins.forEach((bin, index) => {
              const offset = 4 + index * 4;
              const growth0 = values[offset] ?? 0n;
              const growth1 = values[offset + 1] ?? 0n;
              const previous0 = values[offset + 2] ?? 0n;
              const previous1 = values[offset + 3] ?? 0n;
              const shares = BigInt(bin.shares.toFixed(0));
              if (growth0 > previous0) cumulative0 += (shares * (growth0 - previous0)) / Q128;
              if (growth1 > previous1) cumulative1 += (shares * (growth1 - previous1)) / Q128;
            });
            const basis0 = cumulative0 > claimed0 ? cumulative0 - claimed0 : 0n;
            const basis1 = cumulative1 > claimed1 ? cumulative1 - claimed1 : 0n;
            return {
              positionId: tail.positionId.toString(),
              pendingBasis0Raw: basis0.toString(),
              pendingBasis1Raw: basis1.toString(),
              pendingReward0Raw: ((basis0 * BigInt(rewardBps)) / 10_000n).toString(),
              pendingReward1Raw: ((basis1 * BigInt(rewardBps)) / 10_000n).toString(),
            };
          })
        );
        const tails = rows.filter(row => row !== null);
        const total = tails.reduce(
          (sum, row) => ({
            basis0: sum.basis0 + BigInt(row.pendingBasis0Raw),
            basis1: sum.basis1 + BigInt(row.pendingBasis1Raw),
            reward0: sum.reward0 + BigInt(row.pendingReward0Raw),
            reward1: sum.reward1 + BigInt(row.pendingReward1Raw),
          }),
          { basis0: 0n, basis1: 0n, reward0: 0n, reward1: 0n }
        );
        return {
          calloutId: params.data.id,
          sourcePositionId: source.positionId.toString(),
          tailers: source._count.tails,
          rewardBps: Number(rewardBps),
          blockNumber: blockNumber.toString(),
          supported: true,
          tokens: [
            {
              ...tokenMeta[0],
              pendingBasisRaw: total.basis0.toString(),
              pendingRewardRaw: total.reward0.toString(),
            },
            {
              ...tokenMeta[1],
              pendingBasisRaw: total.basis1.toString(),
              pendingRewardRaw: total.reward1.toString(),
            },
          ],
          tails,
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );

  // DAMM and DLMM use distinct exact liquidity math behind one authenticated boundary.
  // eslint-disable-next-line complexity
  app.post(
    '/v1/callouts/:id/tail-prepare',
    { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const session = await resolveSession(request.cookies[SESSION_COOKIE_NAME]);
      if (!session) return reply.status(401).send({ error: 'AUTHENTICATION_REQUIRED' });
      const params = paramsSchema.safeParse(request.params);
      const body = bodySchema.safeParse(request.body);
      if (!params.success || !body.success)
        return reply.status(400).send({ error: 'INVALID_TAIL_PREPARATION' });
      if (
        !session.user.wallets.some(
          wallet => wallet.address.toLowerCase() === body.data.walletAddress
        )
      )
        return reply.status(403).send({ error: 'LINKED_WALLET_REQUIRED' });
      try {
        const source = await prisma.callout.findFirst({
          where: { id: params.data.id, chainId, ...visibleCalloutWhere },
          select: {
            id: true,
            poolId: true,
            position: {
              select: {
                id: true,
                owner: true,
                status: true,
                lowerBin: true,
                upperBin: true,
                shape: true,
              },
            },
            pool: {
              select: {
                address: true,
                type: true,
                tokenX: true,
                tokenY: true,
                tokenXDecimals: true,
                tokenYDecimals: true,
                binStep: true,
                canonical: true,
              },
            },
          },
        });
        if (!source?.pool.canonical) throw new TailPrepareError(404, 'CALLOUT_NOT_FOUND');
        if (source.position.status !== 'open')
          throw new TailPrepareError(409, 'SOURCE_POSITION_NOT_OPEN');
        if (source.position.owner.toLowerCase() === body.data.walletAddress)
          throw new TailPrepareError(409, 'SELF_TAIL_NOT_ALLOWED');
        const intent = await prisma.calloutIntent.findFirst({
          where: {
            id: body.data.intentId,
            userId: session.userId,
            chainId,
            poolId: source.poolId,
            sourceCalloutId: source.id,
            kind: 'tail',
            mode: body.data.mode,
            consumedAt: null,
            expiresAt: { gt: new Date() },
          },
        });
        if (
          !intent?.referrer ||
          intent.referrer.toLowerCase() !== source.position.owner.toLowerCase()
        )
          throw new TailPrepareError(404, 'TAIL_INTENT_NOT_FOUND');
        if (source.pool.tokenXDecimals === null || source.pool.tokenYDecimals === null)
          throw new TailPrepareError(409, 'TOKEN_DECIMALS_UNAVAILABLE');
        let amount0: bigint;
        let amount1: bigint;
        try {
          amount0 = parseUnits(body.data.amountX, source.pool.tokenXDecimals);
          amount1 = parseUnits(body.data.amountY, source.pool.tokenYDecimals);
        } catch {
          throw new TailPrepareError(400, 'INVALID_TOKEN_AMOUNT');
        }
        if (amount0 === 0n && amount1 === 0n)
          throw new TailPrepareError(400, 'INVALID_TOKEN_AMOUNT');
        const blockNumber = await blockProvider(chainId);
        const manager = getFomeoraDeployment(chainId).positionManagerV2 as Address;
        const poolAddress = source.pool.address as Address;
        const deadline = BigInt(Math.floor(Date.now() / 1_000) + DEADLINE_SECONDS);
        // Keep tailing available during the governance upgrade window. The existing
        // implementation has no referrerPosition selector; the upgraded implementation
        // exposes it and receives the canonical source id atomically at creation.
        let supportsReferrerPosition = false;
        try {
          await client.readContract({
            address: manager,
            abi: positionManagerV2Abi,
            functionName: 'referrerPosition',
            args: [source.position.id],
            blockNumber,
          });
          supportsReferrerPosition = true;
        } catch {
          supportsReferrerPosition = false;
        }
        let data: Hex;
        let quote: Record<string, unknown>;
        if (source.pool.type === 'DLMM') {
          const activeBin = await client.readContract({
            address: poolAddress,
            abi: dlmmPoolV2Abi,
            functionName: 'activeBin',
            blockNumber,
          });
          const target =
            body.data.mode === 'same_shape_now'
              ? centeredRange(source.position.lowerBin, source.position.upperBin, activeBin)
              : { lower: source.position.lowerBin, upper: source.position.upperBin };
          const count = target.upper - target.lower + 1;
          if (count < 1 || count > MAX_POSITION_BINS)
            throw new TailPrepareError(409, 'TAIL_RANGE_TOO_WIDE');
          const requestedBins = Array.from({ length: count }, (_, index) => target.lower + index);
          const allocation = allocateRangeAmounts({
            bins: requestedBins,
            activeBin,
            amount0,
            amount1,
            shape: shapeName(source.position.shape),
          });
          const selected = requestedBins
            .map((binId, index) => ({
              binId,
              amount0: allocation.amounts0[index]!,
              amount1: allocation.amounts1[index]!,
            }))
            .filter(bin => bin.amount0 !== 0n || bin.amount1 !== 0n);
          const states = await Promise.all(
            selected.map(bin =>
              client.readContract({
                address: poolAddress,
                abi: dlmmPoolV2Abi,
                functionName: 'binState',
                args: [bin.binId],
                blockNumber,
              })
            )
          );
          const mins = selected.map((bin, index) =>
            minimumShares({
              bin: {
                binId: bin.binId,
                reserve0: states[index]![0],
                reserve1: states[index]![1],
                totalShares: states[index]![2],
              },
              amount0: bin.amount0,
              amount1: bin.amount1,
              binStepBps: source.pool.binStep,
              decimals0: source.pool.tokenXDecimals!,
              decimals1: source.pool.tokenYDecimals!,
              slippageBps: body.data.slippageBps,
            })
          );
          const createParams = {
            pool: poolAddress,
            shape: source.position.shape,
            tag: intent.tag as Hex,
            referrer: intent.referrer as Address,
            expectedActiveBin: activeBin,
            bins: selected.map(bin => bin.binId),
            amountsX: selected.map(bin => bin.amount0),
            amountsY: selected.map(bin => bin.amount1),
            minShares: mins,
            deadline,
          };
          data = supportsReferrerPosition
            ? encodeFunctionData({
                abi: positionManagerV2Abi,
                functionName: 'createRangePositionForTail',
                args: [createParams, source.position.id],
              })
            : encodeFunctionData({
                abi: positionManagerV2Abi,
                functionName: 'createRangePosition',
                args: [createParams],
              });
          quote = {
            mode: body.data.mode,
            pool: source.pool.address,
            poolType: 'DLMM',
            expectedActiveBin: activeBin,
            lowerBin: target.lower,
            upperBin: target.upper,
            shape: source.position.shape,
            requiresTokenX: target.upper >= activeBin,
            requiresTokenY: target.lower < activeBin,
            warnings: [],
            amountXRaw: amount0.toString(),
            amountYRaw: amount1.toString(),
            blockNumber: blockNumber.toString(),
          };
        } else {
          if (amount0 === 0n || amount1 === 0n)
            throw new TailPrepareError(400, 'DAMM_REQUIRES_BOTH_TOKENS');
          const [reserve0, reserve1, totalShares] = await Promise.all([
            client.readContract({
              address: poolAddress,
              abi: dammPoolAbi,
              functionName: 'reserve0',
              blockNumber,
            }),
            client.readContract({
              address: poolAddress,
              abi: dammPoolAbi,
              functionName: 'reserve1',
              blockNumber,
            }),
            client.readContract({
              address: poolAddress,
              abi: dammPoolAbi,
              functionName: 'totalShares',
              blockNumber,
            }),
          ]);
          if (reserve0 === 0n || reserve1 === 0n || totalShares === 0n)
            throw new TailPrepareError(409, 'DAMM_STATE_UNAVAILABLE');
          const share0 = (amount0 * totalShares) / reserve0;
          const share1 = (amount1 * totalShares) / reserve1;
          const minShares =
            ((share0 < share1 ? share0 : share1) * BigInt(10_000 - body.data.slippageBps)) /
            10_000n;
          const createParams = {
            pool: poolAddress,
            amountX: amount0,
            amountY: amount1,
            minShares,
            tag: intent.tag as Hex,
            referrer: intent.referrer as Address,
            deadline,
          };
          data = supportsReferrerPosition
            ? encodeFunctionData({
                abi: positionManagerV2Abi,
                functionName: 'createDammPositionForTail',
                args: [createParams, source.position.id],
              })
            : encodeFunctionData({
                abi: positionManagerV2Abi,
                functionName: 'createDammPosition',
                args: [createParams],
              });
          quote = {
            mode: body.data.mode,
            pool: source.pool.address,
            poolType: 'DAMM',
            expectedActiveBin: null,
            lowerBin: null,
            upperBin: null,
            shape: source.position.shape,
            requiresTokenX: true,
            requiresTokenY: true,
            warnings: [],
            amountXRaw: amount0.toString(),
            amountYRaw: amount1.toString(),
            blockNumber: blockNumber.toString(),
          };
        }
        const tokens = [source.pool.tokenX as Address, source.pool.tokenY as Address] as const;
        const amounts = [amount0, amount1] as const;
        const approvals = (
          await Promise.all(
            tokens.map(async (token, index) => {
              const amount = amounts[index]!;
              if (amount === 0n) return null;
              const allowance = await client.readContract({
                address: token,
                abi: erc20Abi,
                functionName: 'allowance',
                args: [body.data.walletAddress, manager],
              });
              if (allowance === amount) return null;
              const approvalData = encodeFunctionData({
                abi: erc20Abi,
                functionName: 'approve',
                args: [manager, amount],
              });
              const gas = await client.estimateGas({
                account: body.data.walletAddress,
                to: token,
                data: approvalData,
                value: 0n,
              });
              return { chainId, to: token, data: approvalData, value: '0x0', gas: toHex(gas) };
            })
          )
        ).filter(approval => approval !== null);
        let gas: bigint | null = null;
        if (approvals.length === 0) {
          try {
            gas = await client.estimateGas({
              account: body.data.walletAddress,
              to: manager,
              data,
              value: 0n,
            });
          } catch {
            throw new TailPrepareError(409, 'TAIL_SIMULATION_FAILED');
          }
        }
        return {
          quote,
          approvals,
          create: {
            chainId,
            to: manager,
            data,
            value: '0x0',
            ...(gas === null ? {} : { gas: toHex(gas) }),
          },
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );

  app.post(
    '/v1/callouts/:id/reward-claim-prepare',
    { config: { rateLimit: { max: 20, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const session = await resolveSession(request.cookies[SESSION_COOKIE_NAME]);
      if (!session) return reply.status(401).send({ error: 'AUTHENTICATION_REQUIRED' });
      const params = paramsSchema.safeParse(request.params);
      const body = rewardClaimBodySchema.safeParse(request.body);
      if (!params.success || !body.success)
        return reply.status(400).send({ error: 'INVALID_REWARD_CLAIM' });
      if (
        !session.user.wallets.some(
          wallet => wallet.address.toLowerCase() === body.data.walletAddress
        )
      )
        return reply.status(403).send({ error: 'LINKED_WALLET_REQUIRED' });

      try {
        const source = await prisma.callout.findFirst({
          where: { id: params.data.id, chainId, ...visibleCalloutWhere },
          select: {
            position: { select: { owner: true, status: true } },
            tails: { select: { positionId: true }, orderBy: { createdAt: 'asc' } },
          },
        });
        if (!source) throw new TailPrepareError(404, 'CALLOUT_NOT_FOUND');
        if (source.position.owner.toLowerCase() !== body.data.walletAddress)
          throw new TailPrepareError(403, 'CALLOUT_OWNER_REQUIRED');
        if (source.position.status !== 'open')
          throw new TailPrepareError(409, 'SOURCE_POSITION_NOT_OPEN');
        if (source.tails.length === 0) throw new TailPrepareError(409, 'NO_TAIL_POSITIONS');

        const blockNumber = await blockProvider(chainId);
        const deployment = getFomeoraDeployment(chainId);
        const splitter = deployment.feeSplitter as Address;
        const [manager, rewardBps] = await Promise.all([
          client.readContract({
            address: splitter,
            abi: feeSplitterAbi,
            functionName: 'positionManager',
            blockNumber,
          }),
          client.readContract({
            address: splitter,
            abi: feeSplitterAbi,
            functionName: 'tailRewardBps',
            blockNumber,
          }),
        ]);
        if (manager === '0x0000000000000000000000000000000000000000' || rewardBps === 0)
          throw new TailPrepareError(409, 'TAIL_REWARDS_NOT_ACTIVE');

        const chunks = Array.from({ length: Math.ceil(source.tails.length / 50) }, (_, index) =>
          source.tails.slice(index * 50, index * 50 + 50)
        );
        const transactions = await Promise.all(
          chunks.map(async chunk => {
            const data = encodeFunctionData({
              abi: feeSplitterAbi,
              functionName: 'claimTailRewardsBatch',
              args: [chunk.map(tail => tail.positionId)],
            });
            try {
              const gas = await client.estimateGas({
                account: body.data.walletAddress,
                to: splitter,
                data,
                value: 0n,
              });
              return { chainId, to: splitter, data, value: '0x0' as Hex, gas: toHex(gas) };
            } catch {
              throw new TailPrepareError(409, 'TAIL_REWARD_SIMULATION_FAILED');
            }
          })
        );
        return {
          transaction: transactions[0]!,
          transactions,
          expiresAt: new Date(Date.now() + DEADLINE_SECONDS * 1_000).toISOString(),
        };
      } catch (error) {
        return sendError(reply, error);
      }
    }
  );
}
