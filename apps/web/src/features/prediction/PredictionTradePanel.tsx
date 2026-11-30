'use client';

import { ApiPredictionTradePreparationSchema, type ApiPredictionMarket, type ApiPredictionTradePreparation } from '@fomeora/types';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useSWRConfig } from 'swr';

import { friendlyErrorMessage } from '@/components/feedback/friendlyError';
import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/Button';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';

type Side = 'buyYes' | 'sellYes' | 'buyNo' | 'sellNo';

export function PredictionTradePanel({ market, embedded = false, initialSide = 'buyYes' }: { market: ApiPredictionMarket; embedded?: boolean; initialSide?: Side }) {
  const wallet = useWallet();
  const showResult = useToast(state => state.show);
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [side, setSide] = useState<Side>(initialSide);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [prepared, setPrepared] = useState<ApiPredictionTradePreparation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const requestPreparation = () => browserApiRequest(
    `/v1/markets/${market.id}/trades/prepare`,
    ApiPredictionTradePreparationSchema,
    { method: 'POST', body: { walletAddress: wallet.account, side, amount, slippageBps: 100 } }
  );

  const prepare = async () => {
    if (!wallet.account) return void wallet.connect();
    if (wallet.config && wallet.chainId !== wallet.config.chainId) return void wallet.switchNetwork();
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const result = await requestPreparation();
      setPrepared(result);
    } catch (cause) {
      setError(friendlyErrorMessage(cause instanceof Error ? cause.message : 'PREDICTION_TRADE_FAILED'));
    } finally {
      setBusy(false);
    }
  };

  const execute = async () => {
    if (!prepared || !wallet.account) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      for (const [index, approval] of prepared.approvals.entries()) {
        setStatus(`Confirm token approval ${index + 1} of ${prepared.approvals.length} in your wallet.`);
        const hash = await sendPreparedTransaction(approval, wallet.account);
        const receipt = await waitForWalletReceipt(hash);
        if (receipt.status !== 'success') throw new Error('TOKEN_APPROVAL_FAILED');
      }
      const current = prepared.approvals.length ? await requestPreparation() : prepared;
      if (current.approvals.length) throw new Error('TOKEN_APPROVAL_NOT_INDEXED');
      setPrepared(current);
      setStatus('Quote refreshed. Confirm the prediction trade in your wallet.');
      const hash = await sendPreparedTransaction(current.trade, wallet.account);
      const receipt = await waitForWalletReceipt(hash);
      if (receipt.status !== 'success') throw new Error('PREDICTION_TRADE_FAILED');
      showResult('Your prediction trade is confirmed on Robinhood Chain.', {
        title: 'Trade confirmed', tone: 'success', transactionHash: hash,
        ...(wallet.config ? { explorerUrl: wallet.config.explorerUrl } : {}),
      });
      setAmount('');
      setPrepared(null);
      setStatus(null);
      await mutate(['fomeora-api', `/v1/markets/${market.id}/accounts/${wallet.account}`]);
      window.dispatchEvent(new CustomEvent('fomeora:prediction-market-updated', { detail: { marketId: market.id } }));
      router.refresh();
    } catch (cause) {
      setError(friendlyErrorMessage(cause instanceof Error ? cause.message : 'PREDICTION_TRADE_FAILED'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={embedded ? 'p-5' : 'glass p-5'}>
      <p className="t-label text-muted">Trade outcome</p>
      <div className="mt-3 grid grid-cols-2 gap-px bg-line">
        {(['buyYes', 'buyNo', 'sellYes', 'sellNo'] as const).map(value => (
          <button
            key={value}
            type="button"
            aria-pressed={side === value}
            onClick={() => { setSide(value); setPrepared(null); setError(null); setStatus(null); }}
            className={`min-h-11 px-3 text-sm transition-colors ${side === value ? 'bg-white text-black' : 'bg-panel text-muted hover:text-fg'}`}
          >
            {value === 'buyYes' ? 'Buy YES' : value === 'buyNo' ? 'Buy NO' : value === 'sellYes' ? 'Sell YES' : 'Sell NO'}
          </button>
        ))}
      </div>
      <label className="t-label mt-5 block text-muted">Amount · USDG / outcome</label>
      <input
        value={amount}
        onChange={event => { setAmount(event.target.value); setPrepared(null); setError(null); setStatus(null); }}
        inputMode="decimal"
        placeholder="0.00"
        className="glass-control mt-2 min-h-12 w-full px-3 text-lg text-fg"
      />
      <p className="mt-3 text-xs leading-relaxed text-muted">
        One percent slippage limit. The wallet shows each required token approval before the trade.
      </p>
      {prepared ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-y border-line py-4 text-sm">
          <div><dt className="t-label text-muted">Estimated output</dt><dd className="mt-1 text-fg">{prepared.quote.estimatedOutput}</dd></div>
          <div><dt className="t-label text-muted">Minimum output</dt><dd className="mt-1 text-fg">{prepared.quote.minimumOutput}</dd></div>
          <div><dt className="t-label text-muted">Current fee</dt><dd className="mt-1 text-fg">{(prepared.quote.feeBps / 100).toFixed(2)}%</dd></div>
          <div><dt className="t-label text-muted">Bins crossed</dt><dd className="mt-1 text-fg">{prepared.quote.binsConsumed}</dd></div>
        </dl>
      ) : null}
      {status ? <p className="mt-3 text-sm text-muted">{status}</p> : null}
      {error ? <p className="mt-3 text-sm text-down">{error}</p> : null}
      <Button className="mt-5 w-full" variant="primary" disabled={busy || !amount || market.state !== 'trading'} onClick={() => void (prepared ? execute() : prepare())}>
        {busy ? 'Preparing…' : !wallet.account ? 'Connect wallet' : prepared ? 'Confirm in wallet' : `Review ${side.replace(/([A-Z])/g, ' $1')}`}
      </Button>
    </div>
  );
}
