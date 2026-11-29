import type { Prisma } from '@fomeora/database';
import type { Address, Hex } from 'viem';

import type { IndexerClient } from './chain-client.js';

const femBuybackBurnerEventsAbi = [
  {
    type: 'event',
    name: 'Received',
    inputs: [
      { name: 'token', type: 'address', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'treasuryAmount', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'BuybackExecuted',
    inputs: [
      { name: 'tokenIn', type: 'address', indexed: true },
      { name: 'amountIn', type: 'uint256', indexed: false },
      { name: 'femOut', type: 'uint256', indexed: false },
      { name: 'executor', type: 'address', indexed: true },
      { name: 'tip', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'Burned',
    inputs: [
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'totalBurned', type: 'uint256', indexed: false },
    ],
  },
] as const;

type Projection = {
  transactionHash: Hex;
  logIndex: number;
  blockNumber: bigint;
  timestamp: Date;
  eventType: 'received' | 'executed' | 'burned';
  token?: Address;
  amount?: bigint;
  treasuryAmount?: bigint;
  femOut?: bigint;
  executor?: Address;
  tip?: bigint;
  totalBurned?: bigint;
};

function mined(
  log: { transactionHash: Hex | null; logIndex: number | null; blockNumber: bigint | null },
  timestamps: Map<bigint, Date>
) {
  if (!log.transactionHash || log.logIndex === null || log.blockNumber === null) {
    throw new Error('UNMINED_FEM_BUYBACK_EVENT');
  }
  const timestamp = timestamps.get(log.blockNumber);
  if (!timestamp) throw new Error('FEM_BUYBACK_TIMESTAMP_MISSING');
  return {
    transactionHash: log.transactionHash,
    logIndex: log.logIndex,
    blockNumber: log.blockNumber,
    timestamp,
  };
}

export async function collectFemBuybackEvents(
  client: IndexerClient,
  burner: Address | undefined,
  fromBlock: bigint,
  toBlock: bigint
): Promise<readonly Projection[]> {
  if (!burner) return [];
  const [received, executed, burned] = await Promise.all([
    client.getContractEvents({
      address: burner,
      abi: femBuybackBurnerEventsAbi,
      eventName: 'Received',
      fromBlock,
      toBlock,
      strict: true,
    }),
    client.getContractEvents({
      address: burner,
      abi: femBuybackBurnerEventsAbi,
      eventName: 'BuybackExecuted',
      fromBlock,
      toBlock,
      strict: true,
    }),
    client.getContractEvents({
      address: burner,
      abi: femBuybackBurnerEventsAbi,
      eventName: 'Burned',
      fromBlock,
      toBlock,
      strict: true,
    }),
  ]);
  const logs = [...received, ...executed, ...burned];
  const blockNumbers = [
    ...new Set(logs.flatMap(log => (log.blockNumber === null ? [] : [log.blockNumber]))),
  ];
  const timestamps = new Map<bigint, Date>();
  await Promise.all(
    blockNumbers.map(async blockNumber => {
      const block = await client.getBlock({ blockNumber });
      timestamps.set(blockNumber, new Date(Number(block.timestamp) * 1_000));
    })
  );
  return [
    ...received.map(log => ({
      ...mined(log, timestamps),
      eventType: 'received' as const,
      token: log.args.token,
      amount: log.args.amount,
      treasuryAmount: log.args.treasuryAmount,
    })),
    ...executed.map(log => ({
      ...mined(log, timestamps),
      eventType: 'executed' as const,
      token: log.args.tokenIn,
      amount: log.args.amountIn,
      femOut: log.args.femOut,
      executor: log.args.executor,
      tip: log.args.tip,
    })),
    ...burned.map(log => ({
      ...mined(log, timestamps),
      eventType: 'burned' as const,
      amount: log.args.amount,
      totalBurned: log.args.totalBurned,
    })),
  ].sort((left, right) => {
    const block = Number(left.blockNumber - right.blockNumber);
    return block || left.logIndex - right.logIndex;
  });
}

export async function persistFemBuybackEvents(
  transaction: Prisma.TransactionClient,
  chainId: number,
  events: readonly Projection[]
) {
  for (const event of events) {
    await transaction.femBuybackEvent.upsert({
      where: {
        chainId_transactionHash_logIndex: {
          chainId,
          transactionHash: event.transactionHash,
          logIndex: event.logIndex,
        },
      },
      create: {
        chainId,
        transactionHash: event.transactionHash,
        logIndex: event.logIndex,
        eventType: event.eventType,
        token: event.token?.toLowerCase() ?? null,
        amount: event.amount?.toString() ?? null,
        treasuryAmount: event.treasuryAmount?.toString() ?? null,
        femOut: event.femOut?.toString() ?? null,
        executor: event.executor?.toLowerCase() ?? null,
        tip: event.tip?.toString() ?? null,
        totalBurned: event.totalBurned?.toString() ?? null,
        blockNumber: event.blockNumber,
        timestamp: event.timestamp,
      },
      update: {
        eventType: event.eventType,
        token: event.token?.toLowerCase() ?? null,
        amount: event.amount?.toString() ?? null,
        treasuryAmount: event.treasuryAmount?.toString() ?? null,
        femOut: event.femOut?.toString() ?? null,
        executor: event.executor?.toLowerCase() ?? null,
        tip: event.tip?.toString() ?? null,
        totalBurned: event.totalBurned?.toString() ?? null,
        blockNumber: event.blockNumber,
        timestamp: event.timestamp,
        canonical: true,
      },
    });
    if (event.eventType === 'executed') {
      const dedupKey = `${chainId}:${event.transactionHash}:${event.logIndex}:fem.buyback.executed`;
      await transaction.outboxEvent.upsert({
        where: { dedupKey },
        create: {
          dedupKey,
          topic: 'fem.buyback.executed',
          aggregateId: event.transactionHash,
          chainId,
          blockNumber: event.blockNumber,
          payload: {
            transactionHash: event.transactionHash,
            tokenIn: event.token!.toLowerCase(),
            amountInRaw: event.amount!.toString(),
            femOutRaw: event.femOut!.toString(),
            executor: event.executor!.toLowerCase(),
          },
        },
        update: { canonical: true },
      });
    }
  }
}
