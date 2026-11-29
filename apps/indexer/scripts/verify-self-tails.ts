import { prisma } from '@fomeora/database';

const rows = await prisma.tail.findMany({
  where: { selfTail: true },
  orderBy: [{ createdAt: 'asc' }, { positionId: 'asc' }],
  select: {
    chainId: true,
    positionId: true,
    tailerWallet: true,
    tailerUserId: true,
    selfTailReason: true,
    createdAt: true,
    callout: {
      select: {
        id: true,
        userId: true,
        user: { select: { handle: true } },
        position: { select: { owner: true } },
      },
    },
  },
});

const wallets = [
  ...new Set(
    rows.flatMap(row =>
      [row.tailerWallet, row.callout.position.owner].map(value => value.toLowerCase())
    )
  ),
];
const fundingRows = await prisma.walletFundingEvidence.findMany({
  where: {
    OR:
      rows.length === 0
        ? undefined
        : [...new Set(rows.map(row => row.chainId))].map(chainId => ({
            chainId,
            wallet: { in: wallets },
          })),
  },
});
const fundingByWallet = new Map(
  fundingRows.map(row => [`${row.chainId}:${row.wallet}`, row] as const)
);

function fundingEvidence(chainId: number, wallet: string) {
  const row = fundingByWallet.get(`${chainId}:${wallet.toLowerCase()}`);
  return row?.funder
    ? {
        wallet: row.wallet,
        funder: row.funder,
        kind: row.kind,
        token: row.token,
        transactionHash: row.transactionHash,
        blockNumber: row.blockNumber?.toString() ?? null,
        fundedAt: row.fundedAt?.toISOString() ?? null,
      }
    : null;
}

process.stdout.write(
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      flaggedPairs: rows.map(row => ({
        chainId: row.chainId,
        calloutId: row.callout.id,
        sourcePositionOwner: row.callout.position.owner,
        tailPositionId: row.positionId.toString(),
        tailerWallet: row.tailerWallet,
        reason: row.selfTailReason,
        evidence:
          row.selfTailReason === 'same_x_identity'
            ? {
                sharedUserId: row.callout.userId,
                handle: row.callout.user.handle,
                tailerUserId: row.tailerUserId,
              }
            : {
                sourceFunding: fundingEvidence(row.chainId, row.callout.position.owner),
                tailerFunding: fundingEvidence(row.chainId, row.tailerWallet),
              },
        createdAt: row.createdAt.toISOString(),
      })),
    },
    null,
    2
  )}\n`
);

await prisma.$disconnect();
