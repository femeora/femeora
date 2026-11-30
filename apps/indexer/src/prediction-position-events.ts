import { prisma } from '@fomeora/database';
import { getAddress, parseAbiItem, type Address } from 'viem';

import type { IndexerClient } from './chain-client.js';

const createdEvent = parseAbiItem('event PredictionPositionCreated(uint256 indexed positionId,address indexed owner,address indexed pool,uint16 lowerBin,uint16 upperBin,address referrer,uint256 sourcePositionId)');

export async function indexPredictionTails(input: { client: IndexerClient; chainId: number; manager?: string; fromBlock?: number; toBlock: bigint }) {
  if (!input.manager || input.fromBlock === undefined) return 0;
  const manager = getAddress(input.manager) as Address;
  const logs = await input.client.getLogs({ address: manager, event: createdEvent, fromBlock: BigInt(input.fromBlock), toBlock: input.toBlock });
  let indexed = 0;
  for (const log of logs) {
    const sourcePositionId = log.args.sourcePositionId;
    const positionId = log.args.positionId;
    const owner = log.args.owner;
    if (!sourcePositionId || !positionId || !owner) continue;
    const callout = await prisma.predictionCallout.findUnique({ where: { chainId_positionId: { chainId: input.chainId, positionId: sourcePositionId } }, select: { id: true, userId: true } });
    if (!callout) continue;
    const wallet = await prisma.wallet.findUnique({ where: { address: owner.toLowerCase() }, select: { userId: true } });
    await prisma.predictionTail.upsert({
      where: { chainId_positionId: { chainId: input.chainId, positionId } },
      create: { chainId: input.chainId, positionId, calloutId: callout.id, tailerUserId: wallet?.userId ?? null, tailerWallet: owner.toLowerCase(), sourcePositionId },
      update: { calloutId: callout.id, tailerUserId: wallet?.userId ?? null, tailerWallet: owner.toLowerCase(), sourcePositionId },
    });
    indexed += 1;
  }
  return indexed;
}
