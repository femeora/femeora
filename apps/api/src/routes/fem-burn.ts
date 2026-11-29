import { prisma } from '@fomeora/database';
import type { FastifyInstance } from 'fastify';
import { encodeFunctionData, getAddress, isAddress, type Address, type PublicClient } from 'viem';
import { z } from 'zod';

const FEM_ADDRESS = '0x6f6a3a9b30f783ef9f9f8651e49b797b8c2aa117' as Address;
const DEFAULT_DECIMALS = 18;

const burnerReadAbi = [
  {
    type: 'function',
    name: 'pendingBuyback',
    stateMutability: 'view',
    inputs: [{ name: 'token', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'maxPerExecution',
    stateMutability: 'view',
    inputs: [{ name: 'token', type: 'address' }],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'lastExecutionAt',
    stateMutability: 'view',
    inputs: [{ name: 'token', type: 'address' }],
    outputs: [{ type: 'uint48' }],
  },
  {
    type: 'function',
    name: 'cooldown',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint48' }],
  },
] as const;

const executeDefaultAbi = [
  {
    type: 'function',
    name: 'executeDefault',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'tokenIn', type: 'address' },
      { name: 'amountIn', type: 'uint256' },
      { name: 'minFemOut', type: 'uint256' },
    ],
    outputs: [{ type: 'uint256' }],
  },
] as const;

const preparationBody = z.object({
  walletAddress: z.string().refine(isAddress),
  token: z.string().refine(isAddress),
  amountInRaw: z.string().regex(/^\d+$/),
});

const raw = (value: { toFixed(digits: number): string } | null | undefined) =>
  value?.toFixed(0) ?? '0';

export async function registerFemBurnRoutes(
  app: FastifyInstance,
  chainId: number,
  client: PublicClient,
  burner?: Address
) {
  app.get('/v1/fem/burn', async () => {
    const [events, assets] = await Promise.all([
      prisma.femBuybackEvent.findMany({
        where: { chainId, canonical: true },
        orderBy: [{ blockNumber: 'desc' }, { logIndex: 'desc' }],
        take: 500,
      }),
      prisma.assetCatalog.findMany({
        where: { chainId },
        select: { address: true, symbol: true, decimals: true },
      }),
    ]);
    const metadata = new Map(assets.map(asset => [asset.address.toLowerCase(), asset] as const));
    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1_000;
    const weekAgo = now - 7 * 24 * 60 * 60 * 1_000;
    const burns = events.filter(event => event.eventType === 'burned');
    const sumBurns = (minimumTimestamp: number) =>
      burns
        .filter(event => event.timestamp.getTime() >= minimumTimestamp)
        .reduce((sum, event) => sum + BigInt(raw(event.amount)), 0n)
        .toString();
    const dailyBurns = new Map<string, bigint>();
    for (const event of [...burns].reverse()) {
      const date = event.timestamp.toISOString().slice(0, 10);
      dailyBurns.set(date, (dailyBurns.get(date) ?? 0n) + BigInt(raw(event.amount)));
    }
    let cumulative = 0n;
    const burnHistory = [...dailyBurns.entries()].map(([date, amount]) => {
      cumulative += amount;
      return { date, amountRaw: amount.toString(), cumulativeRaw: cumulative.toString() };
    });
    const executions = events
      .filter(
        event =>
          event.eventType === 'executed' &&
          event.token &&
          event.executor &&
          event.amount &&
          event.femOut
      )
      .slice(0, 50)
      .map(event => {
        const asset = metadata.get(event.token!.toLowerCase());
        return {
          transactionHash: event.transactionHash,
          tokenIn: event.token!,
          tokenSymbol: asset?.symbol ?? 'TOKEN',
          tokenDecimals: asset?.decimals ?? DEFAULT_DECIMALS,
          amountInRaw: raw(event.amount),
          femOutRaw: raw(event.femOut),
          executor: event.executor!,
          tipRaw: raw(event.tip),
          timestamp: event.timestamp.toISOString(),
        };
      });

    const tokens = [
      ...new Set(
        events.flatMap(event => (event.token ? [event.token.toLowerCase() as Address] : []))
      ),
    ];
    const cooldown = burner
      ? await client
          .readContract({ address: burner, abi: burnerReadAbi, functionName: 'cooldown' })
          .catch(() => 0)
      : 0;
    const pending = await Promise.all(
      tokens.map(async token => {
        const asset = metadata.get(token);
        const [amount, maximum, last] = burner
          ? await Promise.all([
              client.readContract({
                address: burner,
                abi: burnerReadAbi,
                functionName: 'pendingBuyback',
                args: [token],
              }),
              client.readContract({
                address: burner,
                abi: burnerReadAbi,
                functionName: 'maxPerExecution',
                args: [token],
              }),
              client.readContract({
                address: burner,
                abi: burnerReadAbi,
                functionName: 'lastExecutionAt',
                args: [token],
              }),
            ]).catch(() => [0n, 0n, 0] as const)
          : ([0n, 0n, 0] as const);
        const next =
          Number(last) === 0 ? null : new Date((Number(last) + Number(cooldown)) * 1_000);
        return {
          token,
          symbol: asset?.symbol ?? 'TOKEN',
          decimals: asset?.decimals ?? DEFAULT_DECIMALS,
          amountRaw: amount.toString(),
          maximumExecutionRaw: maximum.toString(),
          nextEligibleAt: next?.toISOString() ?? null,
        };
      })
    );

    return {
      status: burner ? ('active' as const) : ('not_configured' as const),
      fem: { address: FEM_ADDRESS, symbol: 'FEM' as const, decimals: DEFAULT_DECIMALS },
      burned: {
        allTimeRaw: sumBurns(0),
        sevenDaysRaw: sumBurns(weekAgo),
        twentyFourHoursRaw: sumBurns(dayAgo),
      },
      burnHistory,
      pending,
      executions,
    };
  });

  app.post(
    '/v1/fem/burn/execute-prepare',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!burner) return reply.status(503).send({ error: 'BUYBACK_NOT_ACTIVE' });
      const parsed = preparationBody.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send({ error: 'INVALID_BUYBACK_REQUEST' });
      const token = getAddress(parsed.data.token);
      const amount = BigInt(parsed.data.amountInRaw);
      if (amount === 0n) return reply.status(400).send({ error: 'INVALID_BUYBACK_AMOUNT' });
      const [pending, maximum] = await Promise.all([
        client.readContract({
          address: burner,
          abi: burnerReadAbi,
          functionName: 'pendingBuyback',
          args: [token],
        }),
        client.readContract({
          address: burner,
          abi: burnerReadAbi,
          functionName: 'maxPerExecution',
          args: [token],
        }),
      ]);
      if (amount > pending || maximum === 0n || amount > maximum) {
        return reply.status(409).send({ error: 'BUYBACK_AMOUNT_UNAVAILABLE' });
      }
      const data = encodeFunctionData({
        abi: executeDefaultAbi,
        functionName: 'executeDefault',
        args: [token, amount, 0n],
      });
      const gas = await client
        .estimateGas({
          account: getAddress(parsed.data.walletAddress),
          to: burner,
          data,
          value: 0n,
        })
        .catch(() => null);
      if (gas === null) return reply.status(409).send({ error: 'BUYBACK_NOT_EXECUTABLE' });
      return {
        transaction: {
          chainId,
          to: burner,
          data,
          value: '0x0',
          gas: `0x${((gas * 120n) / 100n).toString(16)}`,
        },
        token,
        amountInRaw: amount.toString(),
        guardedOnChain: true as const,
      };
    }
  );
}
