import { launchpadRevenueVaultAbi, launchpadRevenueVaultFactoryAbi } from '@fomeora/contracts-sdk';
import type { Prisma } from '@fomeora/database';
import type { Address, Hex } from 'viem';

import type { IndexerClient } from './chain-client.js';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const TOTAL_SHARES = 1_000_000n * 10n ** 18n;
const OWNER_LOCK_SECONDS = 30 * 24 * 60 * 60;

type Mined = {
  transactionHash: Hex;
  logIndex: number;
  blockNumber: bigint;
  timestamp: Date;
};

export type RevenueVaultCreatedProjection = Mined & {
  launchpadId: bigint;
  vault: Address;
  owner: Address;
  quoteToken: Address;
  minimumOwnerShares: bigint;
};

export type LaunchpadShareEventProjection = Mined & {
  vault: Address;
  eventType:
    | 'transfer'
    | 'sale_configured'
    | 'sale_cancelled'
    | 'purchase'
    | 'revenue_synced'
    | 'revenue_claimed';
  actor?: Address;
  from?: Address;
  to?: Address;
  token?: Address;
  shares?: bigint;
  quoteAmount?: bigint;
  revenuePerShare?: bigint;
  deadline?: Date;
};

export type LaunchpadShareEventBatch = {
  vaults: RevenueVaultCreatedProjection[];
  events: LaunchpadShareEventProjection[];
};

function mined(
  log: { transactionHash: Hex | null; logIndex: number | null; blockNumber: bigint | null },
  timestamps: Map<bigint, Date>
): Mined {
  if (!log.transactionHash || log.logIndex === null || log.blockNumber === null)
    throw new Error('UNMINED_LAUNCHPAD_SHARE_EVENT');
  const timestamp = timestamps.get(log.blockNumber);
  if (!timestamp) throw new Error('LAUNCHPAD_SHARE_TIMESTAMP_MISSING');
  return {
    transactionHash: log.transactionHash,
    logIndex: log.logIndex,
    blockNumber: log.blockNumber,
    timestamp,
  };
}

export async function collectLaunchpadShareEvents(
  client: IndexerClient,
  factory: Address | undefined,
  existingVaults: readonly Address[],
  fromBlock: bigint,
  toBlock: bigint
): Promise<LaunchpadShareEventBatch> {
  if (!factory) return { vaults: [], events: [] };
  const createdLogs = await client.getContractEvents({
    address: factory,
    abi: launchpadRevenueVaultFactoryAbi,
    eventName: 'RevenueVaultCreated',
    fromBlock,
    toBlock,
    strict: true,
  });
  const vaultAddresses = [
    ...new Set([
      ...existingVaults.map(value => value.toLowerCase()),
      ...createdLogs.map(log => log.args.vault.toLowerCase()),
    ]),
  ] as Address[];
  const [transferLogs, saleLogs, cancelledLogs, purchaseLogs, syncedLogs, claimedLogs] =
    vaultAddresses.length === 0
      ? [[], [], [], [], [], []]
      : await Promise.all([
          client.getContractEvents({
            address: vaultAddresses,
            abi: launchpadRevenueVaultAbi,
            eventName: 'Transfer',
            fromBlock,
            toBlock,
            strict: true,
          }),
          client.getContractEvents({
            address: vaultAddresses,
            abi: launchpadRevenueVaultAbi,
            eventName: 'SaleConfigured',
            fromBlock,
            toBlock,
            strict: true,
          }),
          client.getContractEvents({
            address: vaultAddresses,
            abi: launchpadRevenueVaultAbi,
            eventName: 'SaleCancelled',
            fromBlock,
            toBlock,
            strict: true,
          }),
          client.getContractEvents({
            address: vaultAddresses,
            abi: launchpadRevenueVaultAbi,
            eventName: 'SharesPurchased',
            fromBlock,
            toBlock,
            strict: true,
          }),
          client.getContractEvents({
            address: vaultAddresses,
            abi: launchpadRevenueVaultAbi,
            eventName: 'RevenueSynced',
            fromBlock,
            toBlock,
            strict: true,
          }),
          client.getContractEvents({
            address: vaultAddresses,
            abi: launchpadRevenueVaultAbi,
            eventName: 'RevenueClaimed',
            fromBlock,
            toBlock,
            strict: true,
          }),
        ]);
  const allLogs = [
    ...createdLogs,
    ...transferLogs,
    ...saleLogs,
    ...cancelledLogs,
    ...purchaseLogs,
    ...syncedLogs,
    ...claimedLogs,
  ];
  const blockNumbers = [
    ...new Set(allLogs.flatMap(log => (log.blockNumber === null ? [] : [log.blockNumber]))),
  ];
  const timestamps = new Map<bigint, Date>();
  await Promise.all(
    blockNumbers.map(async blockNumber => {
      const block = await client.getBlock({ blockNumber });
      timestamps.set(blockNumber, new Date(Number(block.timestamp) * 1_000));
    })
  );
  const vaults = createdLogs.map(log => ({
    ...mined(log, timestamps),
    launchpadId: log.args.launchpadId,
    vault: log.args.vault,
    owner: log.args.owner,
    quoteToken: log.args.quoteToken,
    minimumOwnerShares: log.args.minimumOwnerShares,
  }));
  const events: LaunchpadShareEventProjection[] = [
    ...transferLogs.map(log => ({
      ...mined(log, timestamps),
      vault: log.address,
      eventType: 'transfer' as const,
      from: log.args.from,
      to: log.args.to,
      shares: log.args.amount,
    })),
    ...saleLogs.map(log => ({
      ...mined(log, timestamps),
      vault: log.address,
      eventType: 'sale_configured' as const,
      shares: log.args.shares,
      quoteAmount: log.args.pricePerShare,
      deadline: new Date(Number(log.args.deadline) * 1_000),
    })),
    ...cancelledLogs.map(log => ({
      ...mined(log, timestamps),
      vault: log.address,
      eventType: 'sale_cancelled' as const,
      shares: log.args.returnedShares,
    })),
    ...purchaseLogs.map(log => ({
      ...mined(log, timestamps),
      vault: log.address,
      eventType: 'purchase' as const,
      actor: log.args.buyer,
      shares: log.args.shares,
      quoteAmount: log.args.quotePaid,
    })),
    ...syncedLogs.map(log => ({
      ...mined(log, timestamps),
      vault: log.address,
      eventType: 'revenue_synced' as const,
      token: log.args.token,
      quoteAmount: log.args.amount,
      revenuePerShare: log.args.revenuePerShare,
    })),
    ...claimedLogs.map(log => ({
      ...mined(log, timestamps),
      vault: log.address,
      eventType: 'revenue_claimed' as const,
      actor: log.args.account,
      token: log.args.token,
      quoteAmount: log.args.amount,
    })),
  ].sort((left, right) => {
    const block = Number(left.blockNumber - right.blockNumber);
    return block || left.logIndex - right.logIndex;
  });
  return { vaults, events };
}

async function applyBalanceDelta(
  transaction: Prisma.TransactionClient,
  chainId: number,
  vault: string,
  account: string,
  delta: bigint,
  blockNumber: bigint
) {
  if (account === ZERO_ADDRESS || delta === 0n) return;
  const key = { chainId_vaultAddress_account: { chainId, vaultAddress: vault, account } };
  const current = await transaction.launchpadShareBalance.findUnique({
    where: key,
    select: { balance: true },
  });
  const next = BigInt(current?.balance.toFixed(0) ?? '0') + delta;
  if (next < 0n) throw new Error('NEGATIVE_LAUNCHPAD_SHARE_BALANCE');
  await transaction.launchpadShareBalance.upsert({
    where: key,
    create: { chainId, vaultAddress: vault, account, balance: next.toString(), blockNumber },
    update: { balance: next.toString(), blockNumber },
  });
}

export async function persistLaunchpadShareEvents(
  transaction: Prisma.TransactionClient,
  chainId: number,
  batch: LaunchpadShareEventBatch
) {
  for (const created of batch.vaults) {
    const launchpad = await transaction.launchpad.findUniqueOrThrow({
      where: { chainId_launchpadId: { chainId, launchpadId: created.launchpadId } },
      select: { feeRecipient: true },
    });
    await transaction.launchpadRevenueVault.upsert({
      where: { chainId_launchpadId: { chainId, launchpadId: created.launchpadId } },
      create: {
        chainId,
        launchpadId: created.launchpadId,
        address: created.vault.toLowerCase(),
        owner: created.owner.toLowerCase(),
        quoteToken: created.quoteToken.toLowerCase(),
        previousFeeRecipient: launchpad.feeRecipient,
        totalShares: TOTAL_SHARES.toString(),
        minimumOwnerShares: created.minimumOwnerShares.toString(),
        transactionHash: created.transactionHash,
        logIndex: created.logIndex,
        blockNumber: created.blockNumber,
        createdAt: created.timestamp,
      },
      update: {
        address: created.vault.toLowerCase(),
        owner: created.owner.toLowerCase(),
        quoteToken: created.quoteToken.toLowerCase(),
        minimumOwnerShares: created.minimumOwnerShares.toString(),
        canonical: true,
      },
    });
    await transaction.launchpad.update({
      where: { chainId_launchpadId: { chainId, launchpadId: created.launchpadId } },
      data: { feeRecipient: created.vault.toLowerCase() },
    });
    await transaction.launchpadShareEvent.upsert({
      where: {
        chainId_transactionHash_logIndex: {
          chainId,
          transactionHash: created.transactionHash,
          logIndex: created.logIndex,
        },
      },
      create: {
        chainId,
        transactionHash: created.transactionHash,
        logIndex: created.logIndex,
        vaultAddress: created.vault.toLowerCase(),
        eventType: 'vault_created',
        actor: created.owner.toLowerCase(),
        token: created.quoteToken.toLowerCase(),
        blockNumber: created.blockNumber,
        timestamp: created.timestamp,
      },
      update: {
        eventType: 'vault_created',
        actor: created.owner.toLowerCase(),
        token: created.quoteToken.toLowerCase(),
        blockNumber: created.blockNumber,
        timestamp: created.timestamp,
        canonical: true,
      },
    });
    const dedupKey = `${chainId}:${created.transactionHash}:${created.logIndex}:launchpad.shares.created`;
    await transaction.outboxEvent.upsert({
      where: { dedupKey },
      create: {
        dedupKey,
        topic: 'launchpad.shares.created',
        aggregateId: created.launchpadId.toString(),
        chainId,
        blockNumber: created.blockNumber,
        payload: {
          launchpadId: created.launchpadId.toString(),
          vault: created.vault.toLowerCase(),
          owner: created.owner.toLowerCase(),
          quoteToken: created.quoteToken.toLowerCase(),
          transactionHash: created.transactionHash,
        },
      },
      update: { canonical: true },
    });
  }

  for (const event of batch.events) {
    const vault = event.vault.toLowerCase();
    const existing = await transaction.launchpadShareEvent.findUnique({
      where: {
        chainId_transactionHash_logIndex: {
          chainId,
          transactionHash: event.transactionHash,
          logIndex: event.logIndex,
        },
      },
      select: { canonical: true },
    });
    await transaction.launchpadShareEvent.upsert({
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
        vaultAddress: vault,
        eventType: event.eventType,
        actor: event.actor?.toLowerCase() ?? null,
        from: event.from?.toLowerCase() ?? null,
        to: event.to?.toLowerCase() ?? null,
        token: event.token?.toLowerCase() ?? null,
        shares: event.shares?.toString() ?? null,
        quoteAmount: event.quoteAmount?.toString() ?? null,
        revenuePerShare: event.revenuePerShare?.toString() ?? null,
        deadline: event.deadline ?? null,
        blockNumber: event.blockNumber,
        timestamp: event.timestamp,
      },
      update: { canonical: true },
    });
    if (existing?.canonical) continue;

    if (event.eventType === 'transfer') {
      await applyBalanceDelta(
        transaction,
        chainId,
        vault,
        event.from!.toLowerCase(),
        -event.shares!,
        event.blockNumber
      );
      await applyBalanceDelta(
        transaction,
        chainId,
        vault,
        event.to!.toLowerCase(),
        event.shares!,
        event.blockNumber
      );
      const record = await transaction.launchpadRevenueVault.findUniqueOrThrow({
        where: { chainId_address: { chainId, address: vault } },
        select: { owner: true },
      });
      const recipient = event.to!.toLowerCase();
      if (recipient !== ZERO_ADDRESS && recipient !== vault && recipient !== record.owner) {
        await transaction.launchpadRevenueVault.update({
          where: { chainId_address: { chainId, address: vault } },
          data: { outsideHolders: true },
        });
      }
    } else if (event.eventType === 'sale_configured') {
      await transaction.launchpadRevenueVault.update({
        where: { chainId_address: { chainId, address: vault } },
        data: {
          saleSharesRemaining: event.shares!.toString(),
          salePricePerShare: event.quoteAmount!.toString(),
          saleDeadline: event.deadline ?? null,
        },
      });
    } else if (event.eventType === 'sale_cancelled') {
      await transaction.launchpadRevenueVault.update({
        where: { chainId_address: { chainId, address: vault } },
        data: { saleSharesRemaining: '0', salePricePerShare: '0', saleDeadline: null },
      });
    } else if (event.eventType === 'purchase') {
      const record = await transaction.launchpadRevenueVault.findUniqueOrThrow({
        where: { chainId_address: { chainId, address: vault } },
        select: { saleSharesRemaining: true },
      });
      const remaining = BigInt(record.saleSharesRemaining.toFixed(0)) - event.shares!;
      await transaction.launchpadRevenueVault.update({
        where: { chainId_address: { chainId, address: vault } },
        data: {
          saleSharesRemaining: (remaining > 0n ? remaining : 0n).toString(),
          ownerLockedUntil: new Date(event.timestamp.getTime() + OWNER_LOCK_SECONDS * 1_000),
          outsideHolders: true,
        },
      });
    } else if (event.eventType === 'revenue_synced') {
      const record = await transaction.launchpadRevenueVault.findUniqueOrThrow({
        where: { chainId_address: { chainId, address: vault } },
        select: { totalRevenueReceived: true },
      });
      await transaction.launchpadRevenueVault.update({
        where: { chainId_address: { chainId, address: vault } },
        data: {
          totalRevenueReceived: (
            BigInt(record.totalRevenueReceived.toFixed(0)) + event.quoteAmount!
          ).toString(),
        },
      });
    } else if (event.eventType === 'revenue_claimed') {
      const record = await transaction.launchpadRevenueVault.findUniqueOrThrow({
        where: { chainId_address: { chainId, address: vault } },
        select: { totalRevenueClaimed: true },
      });
      await transaction.launchpadRevenueVault.update({
        where: { chainId_address: { chainId, address: vault } },
        data: {
          totalRevenueClaimed: (
            BigInt(record.totalRevenueClaimed.toFixed(0)) + event.quoteAmount!
          ).toString(),
        },
      });
    }

    if (event.eventType === 'purchase' || event.eventType === 'revenue_claimed') {
      const stored = await transaction.launchpadRevenueVault.findUniqueOrThrow({
        where: { chainId_address: { chainId, address: vault } },
        select: { launchpadId: true },
      });
      const dedupKey = `${chainId}:${event.transactionHash}:${event.logIndex}:launchpad.shares`;
      await transaction.outboxEvent.upsert({
        where: { dedupKey },
        create: {
          dedupKey,
          topic:
            event.eventType === 'purchase'
              ? 'launchpad.shares.purchased'
              : 'launchpad.shares.claimed',
          aggregateId: stored.launchpadId.toString(),
          chainId,
          blockNumber: event.blockNumber,
          payload: {
            launchpadId: stored.launchpadId.toString(),
            vault,
            account: event.actor?.toLowerCase() ?? null,
            shares: event.shares?.toString() ?? null,
            quoteAmount: event.quoteAmount?.toString() ?? null,
            transactionHash: event.transactionHash,
          },
        },
        update: {
          payload: {
            launchpadId: stored.launchpadId.toString(),
            vault,
            account: event.actor?.toLowerCase() ?? null,
            shares: event.shares?.toString() ?? null,
            quoteAmount: event.quoteAmount?.toString() ?? null,
            transactionHash: event.transactionHash,
          },
        },
      });
    }
  }
}
