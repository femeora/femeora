import { prisma } from '@fomeora/database';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1_000;
const EMPTY_EVIDENCE_RECHECK_MS = 24 * 60 * 60 * 1_000;

interface AssetTransfer {
  readonly blockNum: string;
  readonly hash: string;
  readonly from: string;
  readonly category: string;
  readonly metadata?: { readonly blockTimestamp?: string } | null;
  readonly rawContract?: { readonly address?: string | null } | null;
}

interface AssetTransferResponse {
  readonly result?: { readonly transfers?: readonly AssetTransfer[] };
  readonly error?: { readonly message?: string };
}

export interface FundingEvidence {
  readonly wallet: string;
  readonly funder: string;
  readonly kind: 'native' | 'quote_token';
  readonly token: string | null;
  readonly transactionHash: string;
  readonly blockNumber: bigint;
  readonly fundedAt: Date;
}

export interface SelfTailFundingInput {
  readonly callerWallet: string;
  readonly tailerWallet: string;
  readonly callerFunding: FundingEvidence | null;
  readonly tailerFunding: FundingEvidence | null;
}

export type FundingSelfTailReason =
  'caller_funded_tailer' | 'tailer_funded_caller' | 'shared_recent_funder';

export function classifyFundingSelfTail(input: SelfTailFundingInput): FundingSelfTailReason | null {
  const caller = input.callerWallet.toLowerCase();
  const tailer = input.tailerWallet.toLowerCase();
  const callerFunder = input.callerFunding?.funder.toLowerCase();
  const tailerFunder = input.tailerFunding?.funder.toLowerCase();

  if (tailerFunder === caller) return 'caller_funded_tailer';
  if (callerFunder === tailer) return 'tailer_funded_caller';
  if (
    callerFunder &&
    tailerFunder &&
    callerFunder === tailerFunder &&
    input.callerFunding &&
    input.tailerFunding &&
    Math.abs(input.callerFunding.fundedAt.getTime() - input.tailerFunding.fundedAt.getTime()) <=
      SEVEN_DAYS_MS
  ) {
    return 'shared_recent_funder';
  }
  return null;
}

async function getFirstTransfer(
  rpcUrl: string,
  wallet: string,
  category: readonly string[],
  contractAddresses?: readonly string[]
): Promise<AssetTransfer | null> {
  const response = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'alchemy_getAssetTransfers',
      params: [
        {
          fromBlock: '0x0',
          toBlock: 'indexed',
          toAddress: wallet,
          category,
          ...(contractAddresses ? { contractAddresses } : {}),
          excludeZeroValue: true,
          withMetadata: true,
          order: 'asc',
          maxCount: '0x1',
        },
      ],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('FUNDING_HISTORY_HTTP_FAILED');
  const payload = (await response.json()) as AssetTransferResponse;
  if (payload.error) throw new Error('FUNDING_HISTORY_RPC_UNSUPPORTED');
  return payload.result?.transfers?.[0] ?? null;
}

function normalizeEvidence(
  wallet: string,
  transfer: AssetTransfer,
  kind: FundingEvidence['kind'],
  token: string | null
): FundingEvidence | null {
  const fundedAtValue = transfer.metadata?.blockTimestamp;
  const fundedAt = fundedAtValue ? new Date(fundedAtValue) : null;
  if (
    !/^0x[a-fA-F0-9]{40}$/.test(transfer.from) ||
    transfer.from === '0x0000000000000000000000000000000000000000' ||
    !fundedAt ||
    Number.isNaN(fundedAt.getTime())
  ) {
    return null;
  }
  return {
    wallet: wallet.toLowerCase(),
    funder: transfer.from.toLowerCase(),
    kind,
    token,
    transactionHash: transfer.hash.toLowerCase(),
    blockNumber: BigInt(transfer.blockNum),
    fundedAt,
  };
}

export async function fetchFirstFundingEvidence(
  rpcUrl: string,
  wallet: string,
  quoteToken: string | null
): Promise<FundingEvidence | null> {
  const [nativeTransfer, quoteTransfer] = await Promise.all([
    getFirstTransfer(rpcUrl, wallet, ['external', 'internal']),
    quoteToken ? getFirstTransfer(rpcUrl, wallet, ['erc20'], [quoteToken]) : null,
  ]);
  const native = nativeTransfer ? normalizeEvidence(wallet, nativeTransfer, 'native', null) : null;
  const quote = quoteTransfer
    ? normalizeEvidence(wallet, quoteTransfer, 'quote_token', quoteToken?.toLowerCase() ?? null)
    : null;
  if (!native) return quote;
  if (!quote) return native;
  return native.blockNumber <= quote.blockNumber ? native : quote;
}

async function loadFundingEvidence(
  chainId: number,
  wallet: string,
  rpcUrl: string,
  quoteToken: string | null
): Promise<FundingEvidence | null> {
  const normalizedWallet = wallet.toLowerCase();
  const cached = await prisma.walletFundingEvidence.findUnique({
    where: { chainId_wallet: { chainId, wallet: normalizedWallet } },
  });
  const cachedIsFresh =
    cached?.funder ||
    (cached && Date.now() - cached.checkedAt.getTime() < EMPTY_EVIDENCE_RECHECK_MS);
  if (cachedIsFresh) {
    return cached.funder &&
      cached.kind &&
      cached.transactionHash &&
      cached.blockNumber &&
      cached.fundedAt
      ? {
          wallet: normalizedWallet,
          funder: cached.funder,
          kind: cached.kind as FundingEvidence['kind'],
          token: cached.token,
          transactionHash: cached.transactionHash,
          blockNumber: cached.blockNumber,
          fundedAt: cached.fundedAt,
        }
      : null;
  }

  const evidence = await fetchFirstFundingEvidence(rpcUrl, normalizedWallet, quoteToken);
  await prisma.walletFundingEvidence.upsert({
    where: { chainId_wallet: { chainId, wallet: normalizedWallet } },
    create: {
      chainId,
      wallet: normalizedWallet,
      funder: evidence?.funder ?? null,
      kind: evidence?.kind ?? null,
      token: evidence?.token ?? null,
      transactionHash: evidence?.transactionHash ?? null,
      blockNumber: evidence?.blockNumber ?? null,
      fundedAt: evidence?.fundedAt ?? null,
      checkedAt: new Date(),
    },
    update: {
      funder: evidence?.funder ?? null,
      kind: evidence?.kind ?? null,
      token: evidence?.token ?? null,
      transactionHash: evidence?.transactionHash ?? null,
      blockNumber: evidence?.blockNumber ?? null,
      fundedAt: evidence?.fundedAt ?? null,
      checkedAt: new Date(),
    },
  });
  return evidence;
}

export async function refreshSelfTailFundingFlags(input: {
  readonly chainId: number;
  readonly rpcUrl?: string | undefined;
  readonly quoteToken?: string | undefined;
}): Promise<{ checked: number; flagged: number }> {
  if (!input.rpcUrl) return { checked: 0, flagged: 0 };
  const tails = await prisma.tail.findMany({
    where: { chainId: input.chainId },
    select: {
      positionId: true,
      tailerWallet: true,
      tailerUserId: true,
      callout: {
        select: {
          userId: true,
          position: { select: { owner: true } },
        },
      },
    },
  });
  const wallets = [
    ...new Set(
      tails.flatMap(tail =>
        [tail.tailerWallet, tail.callout.position.owner].map(value => value.toLowerCase())
      )
    ),
  ];
  const evidence = new Map<string, FundingEvidence | null>();
  for (const wallet of wallets) {
    evidence.set(
      wallet,
      await loadFundingEvidence(
        input.chainId,
        wallet,
        input.rpcUrl,
        input.quoteToken?.toLowerCase() ?? null
      )
    );
  }

  let flagged = 0;
  for (const tail of tails) {
    const sameIdentity = tail.callout.userId === tail.tailerUserId;
    const callerWallet = tail.callout.position.owner.toLowerCase();
    const tailerWallet = tail.tailerWallet.toLowerCase();
    const fundingReason = classifyFundingSelfTail({
      callerWallet,
      tailerWallet,
      callerFunding: evidence.get(callerWallet) ?? null,
      tailerFunding: evidence.get(tailerWallet) ?? null,
    });
    const reason = sameIdentity ? 'same_x_identity' : fundingReason;
    if (reason) flagged += 1;
    await prisma.tail.update({
      where: { chainId_positionId: { chainId: input.chainId, positionId: tail.positionId } },
      data: { selfTail: Boolean(reason), selfTailReason: reason },
    });
  }
  return { checked: tails.length, flagged };
}
