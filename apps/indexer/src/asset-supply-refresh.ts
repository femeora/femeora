import { prisma } from '@fomeora/database';
import type { Address } from 'viem';

import type { IndexerClient } from './chain-client.js';

const totalSupplyAbi = [
  {
    type: 'function',
    name: 'totalSupply',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
] as const;

const REFRESH_AFTER_MS = 6 * 60 * 60 * 1_000;

/** Cache ERC-20 supply for pool assets without adding an RPC read to page requests. */
export async function refreshAssetTotalSupplies(
  client: IndexerClient,
  chainId: number,
): Promise<number> {
  const pools = await prisma.pool.findMany({
    where: { chainId, canonical: true },
    select: { tokenX: true, tokenY: true },
  });
  const addresses = [...new Set(pools.flatMap(pool => [pool.tokenX, pool.tokenY]))];
  if (addresses.length === 0) return 0;
  const staleBefore = new Date(Date.now() - REFRESH_AFTER_MS);
  const assets = await prisma.assetCatalog.findMany({
    where: {
      chainId,
      address: { in: addresses },
      OR: [
        { totalSupplyRaw: null },
        { totalSupplyUpdatedAt: null },
        { totalSupplyUpdatedAt: { lt: staleBefore } },
      ],
    },
    select: { address: true },
    take: 25,
  });
  let refreshed = 0;
  for (const asset of assets) {
    try {
      const totalSupply = await client.readContract({
        address: asset.address as Address,
        abi: totalSupplyAbi,
        functionName: 'totalSupply',
      });
      await prisma.assetCatalog.update({
        where: { chainId_address: { chainId, address: asset.address } },
        data: { totalSupplyRaw: totalSupply.toString(), totalSupplyUpdatedAt: new Date() },
      });
      refreshed += 1;
    } catch {
      // A non-standard token must not interrupt canonical event indexing.
    }
  }
  return refreshed;
}
