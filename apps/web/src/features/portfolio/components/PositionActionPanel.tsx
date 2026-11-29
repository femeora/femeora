'use client';

import {
  ApiPositionActionPreparationSchema,
  ApiTailPendingRewardsSchema,
  ApiTailRewardClaimPreparationSchema,
  type ApiIndexedPosition,
  type ApiPositionActionPreparation,
  type ApiTailPendingRewards,
} from '@fomeora/types';
import { useState } from 'react';
import { formatUnits } from 'viem';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/Button';
import { TxButton } from '@/features/pool/components/TxButton';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';
import { tokenSymbol } from '@/lib/tokens';

import { executePositionAction } from '../executePositionAction';

import { SmartRangePanel } from './SmartRangePanel';

type ActionKind = 'increase' | 'decrease' | 'close';

export function PositionActionPanel({
  position,
  onConfirmed,
}: {
  position: ApiIndexedPosition;
  onConfirmed: () => Promise<unknown>;
}) {
  const migrationRequired = !position.poolCanonical && Boolean(position.replacementPoolAddress);
  const [kind, setKind] = useState<ActionKind>(migrationRequired ? 'close' : 'increase');
  const [amountX, setAmountX] = useState('');
  const [amountY, setAmountY] = useState('');
  const [bps, setBps] = useState(5_000);
  const [preparation, setPreparation] = useState<ApiPositionActionPreparation | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [stage, setStage] = useState('Preparing transaction…');
  const [hash, setHash] = useState<string | null>(null);
  const [tailGuard, setTailGuard] = useState<ApiTailPendingRewards | null>(null);
  const [guardPending, setGuardPending] = useState(false);
  const { account, config, chainId, switchNetwork } = useWallet();
  const router = useRouter();
  const tokenX = tokenSymbol(position.pool.tokenX);
  const tokenY = tokenSymbol(position.pool.tokenY);
  const displayAmount = (raw: string, decimals: number | null, symbol: string) =>
    decimals === null
      ? `${symbol} amount unavailable`
      : `${formatUnits(BigInt(raw), decimals)} ${symbol}`;

  const path = `/v1/positions/${position.id}/${kind}-prepare`;
  const body = () => ({
    walletAddress: account,
    slippageBps: 50,
    ...(kind === 'increase' ? { amountX, amountY } : {}),
    ...(kind === 'decrease' ? { bps } : {}),
  });
  const valid = kind !== 'increase' || Number(amountX) > 0 || Number(amountY) > 0;
  const prepare = () =>
    browserApiRequest(path, ApiPositionActionPreparationSchema, { method: 'POST', body: body() });
  const continueMigration = (confirmedPreparation: ApiPositionActionPreparation) => {
    if (!migrationRequired || !position.replacementPoolAddress) return;
    const activeBin = position.pool.activeBin ?? Math.floor((position.lowerBin + position.upperBin) / 2);
    const step = position.pool.binStep / 10_000;
    const minPct = ((1 + step) ** (position.lowerBin - activeBin) - 1) * 100;
    const maxPct = ((1 + step) ** (position.upperBin - activeBin) - 1) * 100;
    const amountXRaw = confirmedPreparation.quote.minimumAmountXRaw
      ?? (BigInt(confirmedPreparation.quote.amountXRaw) * 9_950n / 10_000n).toString();
    const amountYRaw = confirmedPreparation.quote.minimumAmountYRaw
      ?? (BigInt(confirmedPreparation.quote.amountYRaw) * 9_950n / 10_000n).toString();
    if (position.pool.tokenXDecimals === null || position.pool.tokenYDecimals === null) {
      throw new Error('TOKEN_DECIMALS_UNAVAILABLE');
    }
    const query = new URLSearchParams({
      migrateFrom: position.id,
      shape: position.shape === 0 ? 'spot' : position.shape === 1 ? 'curve' : 'bid-ask',
      minPct: String(minPct),
      maxPct: String(maxPct),
      amountX: formatUnits(BigInt(amountXRaw), position.pool.tokenXDecimals),
      amountY: formatUnits(BigInt(amountYRaw), position.pool.tokenYDecimals),
      ...(position.calloutId ? { sourceCalloutId: position.calloutId } : {}),
    });
    router.push(`/p/${position.chainId}/${position.replacementPoolAddress}?${query.toString()}`);
  };
  const review = async () => {
    if (!account || !valid) return;
    setReviewing(true);
    setReviewError(null);
    setHash(null);
    try {
      if (kind === 'close' && position.calloutId) {
        const pending = await browserApiRequest(
          `/v1/callouts/${position.calloutId}/tail-rewards/pending`,
          ApiTailPendingRewardsSchema
        );
        if (pending.tailers > 0) {
          setTailGuard(pending);
          setPreparation(null);
          return;
        }
      }
      setPreparation(await prepare());
    } catch (cause) {
      setPreparation(null);
      setReviewError(cause instanceof Error ? cause.message : 'POSITION_REVIEW_FAILED');
    } finally {
      setReviewing(false);
    }
  };
  const execute = async () => {
    if (!account || !preparation) throw new Error('POSITION_PREPARATION_REQUIRED');
    const confirmedPreparation = preparation;
    const transactionHash = await executePositionAction({
      account,
      preparation,
      refreshPreparation: prepare,
      onStage: setStage,
    });
    setHash(transactionHash);
    setPreparation(null);
    await onConfirmed();
    if (kind === 'close') continueMigration(confirmedPreparation);
    return transactionHash;
  };
  const choose = (next: ActionKind) => {
    setKind(next);
    setPreparation(null);
    setReviewError(null);
    setHash(null);
    setTailGuard(null);
  };
  const rewardSummary =
    tailGuard?.tokens
      .flatMap(token => {
        const amount = BigInt(token.pendingRewardRaw);
        if (amount === 0n) return [];
        return [
          `${Number(formatUnits(amount, token.decimals)).toLocaleString(undefined, { maximumSignificantDigits: 6 })} ${token.symbol}`,
        ];
      })
      .join(' + ') || '0';
  const closeAnyway = async () => {
    setGuardPending(true);
    setReviewError(null);
    try {
      setPreparation(await prepare());
      setTailGuard(null);
    } catch (cause) {
      setReviewError(cause instanceof Error ? cause.message : 'POSITION_REVIEW_FAILED');
    } finally {
      setGuardPending(false);
    }
  };
  const claimAllAndClose = async () => {
    if (!account || !position.calloutId) return;
    setGuardPending(true);
    setReviewError(null);
    try {
      if (config && chainId !== config.chainId) await switchNetwork();
      const claim = await browserApiRequest(
        `/v1/callouts/${position.calloutId}/reward-claim-prepare`,
        ApiTailRewardClaimPreparationSchema,
        { method: 'POST', body: { walletAddress: account } }
      );
      for (const transaction of claim.transactions ?? [claim.transaction]) {
        setStage('Claim tail rewards');
        const claimHash = await sendPreparedTransaction(transaction, account);
        const receipt = await waitForWalletReceipt(claimHash);
        if (receipt.status !== 'success') throw new Error('TAIL_REWARD_CLAIM_REVERTED');
      }
      const closePreparation = await prepare();
      setStage('Close position');
      const closeHash = await executePositionAction({
        account,
        preparation: closePreparation,
        refreshPreparation: prepare,
        onStage: setStage,
      });
      setHash(closeHash);
      setPreparation(null);
      setTailGuard(null);
      await onConfirmed();
      continueMigration(closePreparation);
    } catch (cause) {
      setReviewError(cause instanceof Error ? cause.message : 'CLAIM_AND_CLOSE_FAILED');
    } finally {
      setGuardPending(false);
    }
  };

  return (
    <div className="grid gap-5 border-t border-line py-4">
      {migrationRequired ? (
        <div className="border border-signal/40 bg-signal/5 p-4">
          <p className="t-label text-signal">Guided pool migration</p>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Step 1 closes this legacy position and claims its pool fees. After confirmation,
            Femeora opens the replacement pool with the same shape and relative range, using the
            conservative minimum amounts from this close review.
          </p>
        </div>
      ) : null}
      {!migrationRequired ? <SmartRangePanel position={position} onConfirmed={onConfirmed} /> : null}
      <div className="grid gap-3 border-t border-line pt-4">
        <p className="t-label text-muted">Manual position actions</p>
        <div className="flex flex-wrap gap-2">
          {(['increase', 'decrease', 'close'] as const).map(actionKind => (
            <Button
              key={actionKind}
              variant={kind === actionKind ? 'primary' : 'ghost'}
              onClick={() => choose(actionKind)}
              className="min-h-9 capitalize"
            >
              {actionKind}
            </Button>
          ))}
        </div>
        {kind === 'increase' ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="t-label text-muted">
              Amount {tokenX}
              <input
                aria-label={`Amount ${tokenX}`}
                className="glass-control mt-1 w-full rounded-[2px] p-2 font-mono text-fg"
                inputMode="decimal"
                value={amountX}
                onChange={event => {
                  setAmountX(event.target.value);
                  setPreparation(null);
                }}
              />
            </label>
            <label className="t-label text-muted">
              Amount {tokenY}
              <input
                aria-label={`Amount ${tokenY}`}
                className="glass-control mt-1 w-full rounded-[2px] p-2 font-mono text-fg"
                inputMode="decimal"
                value={amountY}
                onChange={event => {
                  setAmountY(event.target.value);
                  setPreparation(null);
                }}
              />
            </label>
          </div>
        ) : null}
        {kind === 'decrease' ? (
          <label className="t-label text-muted">
            Remove {bps / 100}%
            <input
              type="range"
              min={100}
              max={9_900}
              step={100}
              value={bps}
              onChange={event => {
                setBps(Number(event.target.value));
                setPreparation(null);
              }}
              className="block h-11 w-full accent-[rgb(var(--signal))]"
            />
          </label>
        ) : null}
        {kind === 'close' ? (
          <p className="text-sm text-down">
            Closing removes all liquidity and burns the position NFT. Review the minimum outputs
            before signing.
          </p>
        ) : null}
        {preparation ? (
          <dl className="t-label grid gap-1 text-muted">
            <div className="flex justify-between">
              <dt>Expected {tokenX}</dt>
              <dd className="text-fg">
                {displayAmount(preparation.quote.amountXRaw, position.pool.tokenXDecimals, tokenX)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Expected {tokenY}</dt>
              <dd className="text-fg">
                {displayAmount(preparation.quote.amountYRaw, position.pool.tokenYDecimals, tokenY)}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Safe block</dt>
              <dd className="text-fg">{preparation.quote.blockNumber}</dd>
            </div>
          </dl>
        ) : null}
        <Button onClick={() => void review()} disabled={!account || !valid || reviewing}>
          {reviewing ? 'Reading safe-block state…' : `Review ${kind}`}
        </Button>
        <p role="alert" className="t-label min-h-4 text-down">
          {reviewError}
        </p>
        <TxButton
          label={`${kind[0]!.toUpperCase()}${kind.slice(1)} position`}
          error={preparation ? null : `Review ${kind} first`}
          onExecute={execute}
          pendingLabel={stage}
        />
        {hash && config ? (
          <a
            className="t-label break-all text-signal hover:underline"
            href={`${config.explorerUrl.replace(/\/$/, '')}/tx/${hash}`}
            target="_blank"
            rel="noreferrer"
          >
            View confirmed transaction {hash}
          </a>
        ) : null}
      </div>
      {tailGuard ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Unclaimed tail rewards"
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
        >
          <div className="glass-raised w-full max-w-lg rounded-[2px] p-6">
            <p className="t-label text-signal">Protect tail rewards</p>
            <h3 className="mt-3 text-xl font-medium">Claim before closing?</h3>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              You have {rewardSummary} in unclaimed tail rewards from {tailGuard.tailers} tailer
              {tailGuard.tailers === 1 ? '' : 's'}. Closing this position forfeits them.
            </p>
            <div className="mt-6 grid gap-2 sm:grid-cols-2">
              <Button onClick={() => void claimAllAndClose()} disabled={guardPending}>
                {guardPending ? 'Processing…' : 'Claim all and close'}
              </Button>
              <Button variant="ghost" onClick={() => void closeAnyway()} disabled={guardPending}>
                Close anyway
              </Button>
            </div>
            <Button
              variant="ghost"
              className="mt-2 w-full"
              onClick={() => setTailGuard(null)}
              disabled={guardPending}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
