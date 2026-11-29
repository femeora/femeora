'use client';

import {
  ApiLaunchpadShareBuyPreparationSchema,
  ApiLaunchpadShareClaimPreparationSchema,
  ApiLaunchpadSharePreparationSchema,
  ApiLaunchpadSharesSchema,
  type ApiPreparedTransaction,
} from '@fomeora/types';
import { useEffect, useMemo, useState } from 'react';
import { formatUnits, type Address } from 'viem';

import { TxButton } from '@/features/pool/components/TxButton';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { TransactionExecutionError } from '@/features/wallet/transactionError';
import { browserApiRequest } from '@/lib/api/client';
import { useApiResource } from '@/lib/api/useApiResource';

const field = 'glass-control min-h-11 w-full rounded-[2px] px-3 text-fg';

async function confirm(transaction: ApiPreparedTransaction, account: Address) {
  const hash = await sendPreparedTransaction(transaction, account);
  const receipt = await waitForWalletReceipt(hash);
  if (receipt.status !== 'success')
    throw new TransactionExecutionError('TRANSACTION_REVERTED', hash);
  return hash;
}

export function LaunchpadShares({
  launchpadId,
  launchpadName,
  owner,
}: {
  launchpadId: string;
  launchpadName: string;
  owner: string;
}) {
  const wallet = useWallet();
  const path = `/v1/launchpads/${launchpadId}/shares${wallet.account ? `?walletAddress=${wallet.account}` : ''}`;
  const resource = useApiResource(path, ApiLaunchpadSharesSchema, { refreshInterval: 20_000 });
  const [shareSymbol, setShareSymbol] = useState(
    () =>
      launchpadName
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 10)
        .toUpperCase() || 'SHARE'
  );
  const [minimumOwnerPercent, setMinimumOwnerPercent] = useState('20');
  const [saleShares, setSaleShares] = useState('100000');
  const [price, setPrice] = useState('0.01');
  const [deadlineDays, setDeadlineDays] = useState('7');
  const [buyShares, setBuyShares] = useState('1000');
  const isOwner = wallet.account?.toLowerCase() === owner.toLowerCase();
  const vault = resource.data?.vault ?? null;
  const hasActiveSale = vault ? BigInt(vault.sale.sharesRemainingRaw) > 0n : false;
  const ownerLockActive = vault?.ownerLockedUntil
    ? new Date(vault.ownerLockedUntil).getTime() > Date.now()
    : false;
  const ownerBalance = useMemo(
    () =>
      vault?.holders.find(holder => holder.account.toLowerCase() === owner.toLowerCase())
        ?.balanceRaw ?? '0',
    [owner, vault?.holders]
  );
  const refreshSoon = () => {
    void resource.mutate();
    window.setTimeout(() => void resource.mutate(), 5_000);
    window.setTimeout(() => void resource.mutate(), 12_000);
  };
  useEffect(() => {
    void resource.mutate();
  }, [wallet.account, resource.mutate]);

  const executeCreate = async () => {
    if (!wallet.account) throw new Error('WALLET_CONNECTION_REQUIRED');
    const prepared = await browserApiRequest(
      `/v1/launchpads/${launchpadId}/shares/create-prepare`,
      ApiLaunchpadSharePreparationSchema,
      {
        method: 'POST',
        body: {
          walletAddress: wallet.account,
          shareSymbol,
          minimumOwnerBps: Number(minimumOwnerPercent) * 100,
        },
      }
    );
    const hash = await confirm(prepared.transaction, wallet.account);
    refreshSoon();
    return hash;
  };
  const executeSale = async () => {
    if (!wallet.account) throw new Error('WALLET_CONNECTION_REQUIRED');
    const days = Number(deadlineDays);
    const deadline = new Date(Date.now() + days * 24 * 60 * 60 * 1_000).toISOString();
    const prepared = await browserApiRequest(
      `/v1/launchpads/${launchpadId}/shares/sale-prepare`,
      ApiLaunchpadSharePreparationSchema,
      {
        method: 'POST',
        body: { walletAddress: wallet.account, shares: saleShares, pricePerShare: price, deadline },
      }
    );
    const hash = await confirm(prepared.transaction, wallet.account);
    refreshSoon();
    return hash;
  };
  const executeCancel = async () => {
    if (!wallet.account) throw new Error('WALLET_CONNECTION_REQUIRED');
    const prepared = await browserApiRequest(
      `/v1/launchpads/${launchpadId}/shares/cancel-prepare`,
      ApiLaunchpadSharePreparationSchema,
      { method: 'POST', body: { walletAddress: wallet.account } }
    );
    const hash = await confirm(prepared.transaction, wallet.account);
    refreshSoon();
    return hash;
  };
  const executeBuy = async () => {
    if (!wallet.account) throw new Error('WALLET_CONNECTION_REQUIRED');
    const prepared = await browserApiRequest(
      `/v1/launchpads/${launchpadId}/shares/buy-prepare`,
      ApiLaunchpadShareBuyPreparationSchema,
      { method: 'POST', body: { walletAddress: wallet.account, shares: buyShares } }
    );
    if (prepared.approval) await confirm(prepared.approval, wallet.account);
    const hash = await confirm(prepared.transaction, wallet.account);
    refreshSoon();
    return hash;
  };
  const executeClaim = async () => {
    if (!wallet.account) throw new Error('WALLET_CONNECTION_REQUIRED');
    const prepared = await browserApiRequest(
      `/v1/launchpads/${launchpadId}/shares/claim-prepare`,
      ApiLaunchpadShareClaimPreparationSchema,
      { method: 'POST', body: { walletAddress: wallet.account } }
    );
    const hash = await confirm(prepared.transaction, wallet.account);
    refreshSoon();
    return hash;
  };

  return (
    <section className="mt-8 border-y border-line py-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="t-label text-signal">Launchpad shares</p>
          <h2 className="mt-1 text-xl font-medium">Launchpad revenue shares</h2>
          <p className="mt-2 max-w-2xl text-sm text-muted">
            Revenue from new launches only. Existing launches keep their original fee recipient.
          </p>
        </div>
        {vault ? <p className="t-label text-faint">Backed by {vault.holderCount} holders</p> : null}
      </div>

      {!resource.data?.enabled ? (
        <p className="glass mt-4 p-4 text-sm text-muted">
          Launchpad Shares will become available after its mainnet factory is activated.
        </p>
      ) : !vault ? (
        isOwner ? (
          <div className="glass mt-4 grid gap-3 p-4 sm:grid-cols-[1fr_1fr_240px] sm:items-end">
            <label className="text-sm text-muted">
              Share ticker
              <input
                className={`${field} mt-2`}
                value={shareSymbol}
                maxLength={12}
                onChange={event =>
                  setShareSymbol(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                }
              />
            </label>
            <label className="text-sm text-muted">
              Owner stake retained · %
              <input
                className={`${field} mt-2`}
                inputMode="numeric"
                value={minimumOwnerPercent}
                onChange={event =>
                  setMinimumOwnerPercent(event.target.value.replace(/\D/g, '').slice(0, 3))
                }
              />
            </label>
            <TxButton
              label="Create revenue vault"
              error={
                shareSymbol.length < 2
                  ? 'Enter a share ticker'
                  : Number(minimumOwnerPercent) < 20 || Number(minimumOwnerPercent) > 100
                    ? 'Owner stake must be between 20% and 100%'
                    : null
              }
              onExecute={executeCreate}
              pendingLabel="Creating revenue vault…"
            />
          </div>
        ) : (
          <p className="glass mt-4 p-4 text-sm text-muted">
            The launchpad owner has not opened revenue shares yet.
          </p>
        )
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="glass p-5">
            <dl className="grid gap-4 sm:grid-cols-2">
              <Metric
                label="Total shares"
                value={Number(formatUnits(BigInt(vault.totalSharesRaw), 18)).toLocaleString()}
              />
              <Metric label="Holders" value={String(vault.holderCount)} />
              <Metric
                label={`Revenue received · ${vault.quoteSymbol}`}
                value={formatUnits(BigInt(vault.totalRevenueReceivedRaw), vault.quoteDecimals)}
              />
              <Metric
                label={`Revenue claimed · ${vault.quoteSymbol}`}
                value={formatUnits(BigInt(vault.totalRevenueClaimedRaw), vault.quoteDecimals)}
              />
              <Metric
                label="Your shares"
                value={Number(formatUnits(BigInt(vault.viewer.balanceRaw), 18)).toLocaleString()}
              />
              <Metric label={`Claimable · ${vault.quoteSymbol}`} value={vault.viewer.claimable} />
            </dl>
            {BigInt(vault.viewer.claimableRaw) > 0n ? (
              <div className="mt-4">
                <TxButton
                  label="Claim revenue"
                  error={null}
                  onExecute={executeClaim}
                  pendingLabel="Claiming revenue…"
                />
              </div>
            ) : null}
          </div>

          {isOwner ? (
            <div className="glass space-y-3 p-5">
              <p className="t-label text-faint">List fixed-price shares</p>
              {hasActiveSale ? (
                <div className="border border-line p-3 text-sm text-muted">
                  <p>
                    Active listing:{' '}
                    {Number(
                      formatUnits(BigInt(vault.sale.sharesRemainingRaw), 18)
                    ).toLocaleString()}{' '}
                    shares at {vault.sale.pricePerShare} {vault.quoteSymbol} each.
                  </p>
                  <div className="mt-3">
                    <TxButton
                      label="Cancel active listing"
                      error={null}
                      onExecute={executeCancel}
                      pendingLabel="Cancelling listing…"
                    />
                  </div>
                </div>
              ) : null}
              <label className="block text-sm text-muted">
                Shares to list
                <input
                  className={`${field} mt-2`}
                  inputMode="decimal"
                  value={saleShares}
                  onChange={event => setSaleShares(event.target.value)}
                />
              </label>
              <label className="block text-sm text-muted">
                Price per share · {vault.quoteSymbol}
                <input
                  className={`${field} mt-2`}
                  inputMode="decimal"
                  value={price}
                  onChange={event => setPrice(event.target.value)}
                />
              </label>
              <label className="block text-sm text-muted">
                Sale duration · days
                <input
                  className={`${field} mt-2`}
                  inputMode="numeric"
                  value={deadlineDays}
                  onChange={event => setDeadlineDays(event.target.value.replace(/\D/g, ''))}
                />
              </label>
              <p className="text-xs text-faint">
                Owner balance {Number(formatUnits(BigInt(ownerBalance), 18)).toLocaleString()} ·
                minimum retained{' '}
                {Number(formatUnits(BigInt(vault.minimumOwnerSharesRaw), 18)).toLocaleString()}{' '}
                shares · 30-day owner lock starts after a purchase.
              </p>
              {ownerLockActive ? (
                <p className="text-xs text-danger">
                  New listings are locked until {new Date(vault.ownerLockedUntil!).toLocaleString()}{' '}
                  after the latest purchase.
                </p>
              ) : null}
              <TxButton
                label="Review share listing"
                error={
                  hasActiveSale
                    ? 'Cancel the active listing first'
                    : ownerLockActive
                      ? `Owner listing lock remains active until ${new Date(
                          vault.ownerLockedUntil!
                        ).toLocaleString()}`
                      : !saleShares || !price || !deadlineDays
                        ? 'Complete the listing fields'
                        : null
                }
                onExecute={executeSale}
                pendingLabel="Listing shares…"
              />
            </div>
          ) : BigInt(vault.sale.sharesRemainingRaw) > 0n ? (
            <div className="glass space-y-3 p-5">
              <p className="t-label text-faint">Fixed-price sale</p>
              <p className="font-mono text-lg">
                {vault.sale.pricePerShare} {vault.quoteSymbol} per share
              </p>
              <p className="text-sm text-muted">
                {Number(formatUnits(BigInt(vault.sale.sharesRemainingRaw), 18)).toLocaleString()}{' '}
                shares available
              </p>
              <label className="block text-sm text-muted">
                Shares to buy
                <input
                  className={`${field} mt-2`}
                  inputMode="decimal"
                  value={buyShares}
                  onChange={event => setBuyShares(event.target.value)}
                />
              </label>
              <TxButton
                label="Review share purchase"
                error={!buyShares ? 'Enter shares to buy' : null}
                onExecute={executeBuy}
                pendingLabel="Buying shares…"
              />
            </div>
          ) : (
            <div className="glass p-5 text-sm text-muted">There is no active share listing.</div>
          )}
        </div>
      )}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="t-label text-faint">{label}</dt>
      <dd className="mt-1 break-all font-mono text-base">{value}</dd>
    </div>
  );
}
