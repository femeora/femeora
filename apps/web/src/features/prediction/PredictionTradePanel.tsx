'use client';

import { ApiPredictionTradePreparationSchema, type ApiPredictionMarket } from '@fomeora/types';
import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { friendlyErrorMessage } from '@/components/feedback/friendlyError';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';

type Side = 'buyYes' | 'sellYes' | 'buyNo' | 'sellNo';

export function PredictionTradePanel({ market }: { market: ApiPredictionMarket }) {
  const wallet = useWallet();
  const [side, setSide] = useState<Side>('buyYes');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const execute = async () => {
    if (!wallet.account) return void wallet.connect();
    if (wallet.config && wallet.chainId !== wallet.config.chainId) return void wallet.switchNetwork();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const prepared = await browserApiRequest(
        `/v1/markets/${market.id}/trades/prepare`,
        ApiPredictionTradePreparationSchema,
        { method: 'POST', body: { walletAddress: wallet.account, side, amount, slippageBps: 100 } }
      );
      for (const approval of prepared.approvals) {
        const hash = await sendPreparedTransaction(approval, wallet.account);
        const receipt = await waitForWalletReceipt(hash);
        if (receipt.status !== 'success') throw new Error('TOKEN_APPROVAL_FAILED');
      }
      const hash = await sendPreparedTransaction(prepared.trade, wallet.account);
      const receipt = await waitForWalletReceipt(hash);
      if (receipt.status !== 'success') throw new Error('PREDICTION_TRADE_FAILED');
      setSuccess(hash);
      setAmount('');
    } catch (cause) {
      setError(friendlyErrorMessage(cause instanceof Error ? cause.message : 'PREDICTION_TRADE_FAILED'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="glass p-5">
      <p className="t-label text-muted">Trade outcome</p>
      <div className="mt-3 grid grid-cols-2 gap-px bg-line">
        {(['buyYes', 'buyNo', 'sellYes', 'sellNo'] as const).map(value => (
          <button
            key={value}
            type="button"
            onClick={() => setSide(value)}
            className={`min-h-11 bg-panel px-3 text-sm ${side === value ? 'text-signal' : 'text-muted'}`}
          >
            {value === 'buyYes' ? 'Buy YES' : value === 'buyNo' ? 'Buy NO' : value === 'sellYes' ? 'Sell YES' : 'Sell NO'}
          </button>
        ))}
      </div>
      <label className="t-label mt-5 block text-muted">Amount · USDG / outcome</label>
      <input
        value={amount}
        onChange={event => setAmount(event.target.value)}
        inputMode="decimal"
        placeholder="0.00"
        className="glass-control mt-2 min-h-12 w-full px-3 text-lg text-fg"
      />
      <p className="mt-3 text-xs leading-relaxed text-muted">
        One percent slippage limit. The wallet shows each required token approval before the trade.
      </p>
      {error ? <p className="mt-3 text-sm text-down">{error}</p> : null}
      {success ? <p className="mt-3 text-sm text-up">Trade confirmed · {success.slice(0, 10)}…</p> : null}
      <Button className="mt-5 w-full" variant="primary" disabled={busy || !amount || market.state !== 'trading'} onClick={() => void execute()}>
        {busy ? 'Confirming…' : wallet.account ? `Review ${side.replace(/([A-Z])/g, ' $1')}` : 'Connect wallet'}
      </Button>
    </aside>
  );
}
