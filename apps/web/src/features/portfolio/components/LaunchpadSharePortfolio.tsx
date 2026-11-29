'use client';

import {
  ApiLaunchpadShareClaimPreparationSchema,
  ApiLaunchpadSharePortfolioSchema,
  ApiLaunchpadSharePreparationSchema,
  type ApiLaunchpadSharePortfolio,
} from '@fomeora/types';
import Link from 'next/link';
import { useState } from 'react';
import { formatUnits, isAddress, parseUnits, type Address } from 'viem';

import { TxButton } from '@/features/pool/components/TxButton';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { TransactionExecutionError } from '@/features/wallet/transactionError';
import { browserApiRequest } from '@/lib/api/client';
import { useApiResource } from '@/lib/api/useApiResource';

export function LaunchpadSharePortfolio({ account }: { account: Address }) {
  const [transferDrafts, setTransferDrafts] = useState<
    Record<string, { recipient: string; shares: string }>
  >({});
  const resource = useApiResource(
    `/v1/launchpad-shares/portfolio?walletAddress=${account}`,
    ApiLaunchpadSharePortfolioSchema,
    { refreshInterval: 20_000 }
  );
  const claim = async (launchpadId: string) => {
    const prepared = await browserApiRequest(
      `/v1/launchpads/${launchpadId}/shares/claim-prepare`,
      ApiLaunchpadShareClaimPreparationSchema,
      { method: 'POST', body: { walletAddress: account } }
    );
    const hash = await sendPreparedTransaction(prepared.transaction, account);
    const receipt = await waitForWalletReceipt(hash);
    if (receipt.status !== 'success')
      throw new TransactionExecutionError('REVENUE_CLAIM_REVERTED', hash);
    void resource.mutate();
    return hash;
  };
  const transfer = async (row: ApiLaunchpadSharePortfolio['data'][number]) => {
    const draft = transferDrafts[row.vault] ?? { recipient: '', shares: '' };
    const prepared = await browserApiRequest(
      `/v1/launchpads/${row.launchpadId}/shares/transfer-prepare`,
      ApiLaunchpadSharePreparationSchema,
      {
        method: 'POST',
        body: { walletAddress: account, recipient: draft.recipient, shares: draft.shares },
      }
    );
    const hash = await sendPreparedTransaction(prepared.transaction, account);
    const receipt = await waitForWalletReceipt(hash);
    if (receipt.status !== 'success')
      throw new TransactionExecutionError('SHARE_TRANSFER_REVERTED', hash);
    setTransferDrafts(current => ({ ...current, [row.vault]: { recipient: '', shares: '' } }));
    void resource.mutate();
    window.setTimeout(() => void resource.mutate(), 5_000);
    return hash;
  };
  if (resource.isLoading)
    return <div className="glass rounded-[2px] p-5 text-muted">Loading launchpad shares…</div>;
  if (resource.error)
    return (
      <div className="glass rounded-[2px] p-5 text-muted">
        Launchpad shares are temporarily unavailable.
      </div>
    );
  const rows = resource.data?.data ?? [];
  if (rows.length === 0)
    return (
      <div className="glass rounded-[2px] p-5 text-muted">
        No launchpad revenue shares in this wallet.
      </div>
    );
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {rows.map(row => (
        <li key={row.vault} className="glass p-5">
          <div className="flex items-center justify-between gap-3">
            <Link href={`/lp/${row.launchpadSlug}`} className="font-medium hover:underline">
              {row.launchpadName}
            </Link>
            <span className="t-label text-faint">Revenue shares</span>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div>
              <dt className="t-label text-faint">Shares</dt>
              <dd className="mt-1 font-mono">
                {Number(formatUnits(BigInt(row.balanceRaw), 18)).toLocaleString()}
              </dd>
            </div>
            <div>
              <dt className="t-label text-faint">Claimable · {row.quoteSymbol}</dt>
              <dd className="mt-1 font-mono">
                {formatUnits(BigInt(row.claimableRaw), row.quoteDecimals)}
              </dd>
            </div>
          </dl>
          {BigInt(row.claimableRaw) > 0n ? (
            <div className="mt-4">
              <TxButton
                label="Claim revenue"
                error={null}
                onExecute={() => claim(row.launchpadId)}
                pendingLabel="Claiming revenue…"
              />
            </div>
          ) : null}
          {BigInt(row.balanceRaw) > 0n ? (
            <details className="mt-4 border-t border-line pt-4">
              <summary className="cursor-pointer text-sm text-muted hover:text-fg">
                Transfer shares
              </summary>
              <div className="mt-3 grid gap-3">
                <label className="text-sm text-muted">
                  Recipient wallet
                  <input
                    className="glass-control mt-2 min-h-11 w-full rounded-[2px] px-3 text-fg"
                    value={transferDrafts[row.vault]?.recipient ?? ''}
                    onChange={event =>
                      setTransferDrafts(current => ({
                        ...current,
                        [row.vault]: {
                          recipient: event.target.value.trim(),
                          shares: current[row.vault]?.shares ?? '',
                        },
                      }))
                    }
                    placeholder="0x…"
                  />
                </label>
                <label className="text-sm text-muted">
                  Shares
                  <input
                    className="glass-control mt-2 min-h-11 w-full rounded-[2px] px-3 text-fg"
                    inputMode="decimal"
                    value={transferDrafts[row.vault]?.shares ?? ''}
                    onChange={event =>
                      setTransferDrafts(current => ({
                        ...current,
                        [row.vault]: {
                          recipient: current[row.vault]?.recipient ?? '',
                          shares: event.target.value,
                        },
                      }))
                    }
                  />
                </label>
                <TxButton
                  label="Review share transfer"
                  error={transferError(
                    transferDrafts[row.vault]?.recipient ?? '',
                    transferDrafts[row.vault]?.shares ?? '',
                    row.balanceRaw,
                    account
                  )}
                  onExecute={() => transfer(row)}
                  pendingLabel="Transferring shares…"
                />
              </div>
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function transferError(
  recipient: string,
  shares: string,
  balanceRaw: string,
  account: Address
): string | null {
  if (!isAddress(recipient)) return 'Enter a valid recipient wallet';
  if (recipient.toLowerCase() === account.toLowerCase()) return 'Choose a different recipient';
  if (!/^\d+(?:\.\d+)?$/.test(shares)) return 'Enter shares to transfer';
  try {
    const amount = parseUnits(shares, 18);
    if (amount === 0n) return 'Enter shares to transfer';
    if (amount > BigInt(balanceRaw)) return 'Share amount exceeds your balance';
  } catch {
    return 'Enter a valid share amount';
  }
  return null;
}
