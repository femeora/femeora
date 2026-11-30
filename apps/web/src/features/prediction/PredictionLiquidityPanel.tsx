'use client';

import { ApiPredictionActionPreparationSchema, type ApiPredictionMarket } from '@fomeora/types';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useSWRConfig } from 'swr';

import { friendlyErrorMessage } from '@/components/feedback/friendlyError';
import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/Button';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';

export function PredictionLiquidityPanel({ market, embedded = false }: { market: ApiPredictionMarket; embedded?: boolean }) {
  const wallet = useWallet();
  const showResult = useToast(state => state.show);
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [action, setAction] = useState<'add' | 'remove'>('add');
  const [lowerBin, setLowerBin] = useState(String(Math.max(1, market.activeBin - 5)));
  const [upperBin, setUpperBin] = useState(String(Math.min(99, market.activeBin + 5)));
  const [outcomeAmount, setOutcomeAmount] = useState('');
  const [collateralAmount, setCollateralAmount] = useState('');
  const [positionId, setPositionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const execute = async () => {
    if (!wallet.account) return void wallet.connect();
    if (wallet.config && wallet.chainId !== wallet.config.chainId) return void wallet.switchNetwork();
    const parsedLowerBin = Number(lowerBin);
    const parsedUpperBin = Number(upperBin);
    if (
      lowerBin === ''
      || upperBin === ''
      || !Number.isInteger(parsedLowerBin)
      || !Number.isInteger(parsedUpperBin)
      || parsedLowerBin < 1
      || parsedUpperBin > 99
      || parsedLowerBin > parsedUpperBin
    ) {
      setMessage('Enter a valid probability range between 1% and 99%.');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const prepared = await browserApiRequest(`/v1/markets/${market.id}/liquidity/prepare`, ApiPredictionActionPreparationSchema, {
        method: 'POST',
        body: { walletAddress: wallet.account, action, lowerBin: parsedLowerBin, upperBin: parsedUpperBin, outcomeAmount, collateralAmount, ...(action === 'remove' ? { positionId } : {}) },
      });
      for (const [index, approval] of (prepared.approvals ?? []).entries()) {
        setMessage(`Confirm token approval ${index + 1} of ${prepared.approvals.length} in your wallet.`);
        const hash = await sendPreparedTransaction(approval, wallet.account);
        const receipt = await waitForWalletReceipt(hash);
        if (receipt.status !== 'success') throw new Error('TOKEN_APPROVAL_FAILED');
      }
      if (prepared.approvals.length) {
        setMessage('Token approvals confirmed. Confirm the liquidity position in your wallet.');
      }
      const hash = await sendPreparedTransaction(prepared.transaction, wallet.account);
      const receipt = await waitForWalletReceipt(hash);
      if (receipt.status !== 'success') throw new Error('PREDICTION_LIQUIDITY_ACTION_FAILED');
      showResult(action === 'add' ? 'Your DLMM prediction position is confirmed.' : 'Your prediction liquidity was removed.', {
        title: action === 'add' ? 'Position opened' : 'Position closed',
        tone: 'success', transactionHash: hash,
        ...(wallet.config ? { explorerUrl: wallet.config.explorerUrl } : {}),
      });
      await mutate(['fomeora-api', `/v1/markets/${market.id}/accounts/${wallet.account}`]);
      await mutate(['fomeora-api', `/v1/markets/${market.id}/positions/${wallet.account}`]);
      window.dispatchEvent(new CustomEvent('fomeora:prediction-market-updated', { detail: { marketId: market.id } }));
      router.refresh();
    } catch (cause) {
      setMessage(friendlyErrorMessage(cause instanceof Error ? cause.message : 'PREDICTION_LIQUIDITY_ACTION_FAILED'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={embedded ? 'p-5' : 'glass p-5'}>
      <div className="flex items-center justify-between gap-4 border-b border-line pb-3">
        <h2 className="font-medium">Provide liquidity</h2>
        <div className="flex gap-3 text-sm"><button type="button" className={action === 'add' ? 'text-signal' : 'text-muted'} onClick={() => setAction('add')}>Add</button><button type="button" className={action === 'remove' ? 'text-signal' : 'text-muted'} onClick={() => setAction('remove')}>Remove</button></div>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label><span className="t-label text-muted">Lower probability · %</span><input className="glass-control mt-2 min-h-11 w-full px-3" type="number" min="1" max="99" value={lowerBin} onChange={e => setLowerBin(e.target.value)} /></label>
        <label><span className="t-label text-muted">Upper probability · %</span><input className="glass-control mt-2 min-h-11 w-full px-3" type="number" min="1" max="99" value={upperBin} onChange={e => setUpperBin(e.target.value)} /></label>
        {action === 'add' ? <><label><span className="t-label text-muted">YES amount</span><input className="glass-control mt-2 min-h-11 w-full px-3" inputMode="decimal" value={outcomeAmount} onChange={e => setOutcomeAmount(e.target.value)} /></label><label><span className="t-label text-muted">USDG amount</span><input className="glass-control mt-2 min-h-11 w-full px-3" inputMode="decimal" value={collateralAmount} onChange={e => setCollateralAmount(e.target.value)} /></label></> : <label className="sm:col-span-2"><span className="t-label text-muted">Position ID</span><input className="glass-control mt-2 min-h-11 w-full px-3" inputMode="numeric" value={positionId} onChange={e => setPositionId(e.target.value.replace(/\D/g, ''))} placeholder="Select a position from the Positions section below" /></label>}
      </div>
      <p className="mt-4 border border-down/40 bg-down/5 p-3 text-xs leading-relaxed text-muted">Prediction LPs can finish entirely on the losing side. If YES resolves at 100%, YES asks sold below settlement and the difference is not recoverable.</p>
      {message ? <p className="mt-3 text-sm text-muted">{message}</p> : null}
      <Button className="mt-4 w-full" variant="primary" disabled={busy || !lowerBin || !upperBin || Number(lowerBin) > Number(upperBin) || (action === 'add' && (!outcomeAmount || !collateralAmount)) || (action === 'remove' && !positionId)} onClick={() => void execute()}>{busy ? 'Confirming…' : wallet.account ? `${action === 'add' ? 'Review liquidity' : market.state === 'resolved' ? 'Remove & redeem' : 'Remove full range'}` : 'Connect wallet'}</Button>
    </div>
  );
}
