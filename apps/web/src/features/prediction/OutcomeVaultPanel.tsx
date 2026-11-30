'use client';

import { ApiPredictionAccountSchema, ApiPredictionActionPreparationSchema, type ApiPredictionMarket } from '@fomeora/types';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { friendlyErrorMessage } from '@/components/feedback/friendlyError';
import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/Button';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';
import { useApiResource } from '@/lib/api/useApiResource';

export function OutcomeVaultPanel({ market, embedded = false }: { market: ApiPredictionMarket; embedded?: boolean }) {
  const wallet = useWallet();
  const showResult = useToast(state => state.show);
  const router = useRouter();
  const account = useApiResource(wallet.account ? `/v1/markets/${market.id}/accounts/${wallet.account}` : null, ApiPredictionAccountSchema);
  const [action, setAction] = useState<'split' | 'merge'>('split');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const execute = async () => {
    if (!wallet.account) return void wallet.connect();
    if (wallet.config && wallet.chainId !== wallet.config.chainId) return void wallet.switchNetwork();
    setBusy(true);
    setMessage(null);
    try {
      const prepared = await browserApiRequest(`/v1/markets/${market.id}/outcomes/prepare`, ApiPredictionActionPreparationSchema, {
        method: 'POST', body: { walletAddress: wallet.account, action, amount },
      });
      for (const approval of prepared.approvals ?? []) {
        const approvalHash = await sendPreparedTransaction(approval, wallet.account);
        const approvalReceipt = await waitForWalletReceipt(approvalHash);
        if (approvalReceipt.status !== 'success') throw new Error('TOKEN_APPROVAL_FAILED');
      }
      const hash = await sendPreparedTransaction(prepared.transaction, wallet.account);
      const receipt = await waitForWalletReceipt(hash);
      if (receipt.status !== 'success') throw new Error('OUTCOME_ACTION_FAILED');
      showResult(action === 'split' ? 'USDG was split into a complete YES and NO set.' : 'The complete set was merged back into USDG.', {
        title: action === 'split' ? 'Outcome set created' : 'Outcome set merged',
        tone: 'success', transactionHash: hash,
        ...(wallet.config ? { explorerUrl: wallet.config.explorerUrl } : {}),
      });
      setAmount('');
      await account.mutate();
      router.refresh();
    } catch (cause) {
      setMessage(friendlyErrorMessage(cause instanceof Error ? cause.message : 'OUTCOME_ACTION_FAILED'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={embedded ? 'p-5' : 'glass p-5'}>
      <div className="flex items-center justify-between gap-4 border-b border-line pb-3">
        <div><h2 className="font-medium">Complete sets</h2><p className="mt-1 text-xs text-muted">1 USDG always creates 1 YES + 1 NO.</p></div>
        <div className="flex gap-3 text-sm"><button type="button" className={action === 'split' ? 'text-signal' : 'text-muted'} onClick={() => setAction('split')}>Split</button><button type="button" className={action === 'merge' ? 'text-signal' : 'text-muted'} onClick={() => setAction('merge')}>Merge</button></div>
      </div>
      <label className="t-label mt-4 block text-muted">Amount · {action === 'split' ? 'USDG' : 'YES + NO'}</label>
      <input className="glass-control mt-2 min-h-11 w-full px-3 text-lg" inputMode="decimal" placeholder="0.00" value={amount} onChange={event => setAmount(event.target.value)} />
      <div className="mt-3 grid grid-cols-3 gap-px bg-line text-center text-xs">
        <div className="bg-panel p-3"><span className="text-muted">USDG</span><p className="mt-1 text-fg">{amount || '0'}</p></div>
        <div className="bg-panel p-3"><span className="text-muted">YES</span><p className="mt-1 text-up">{amount || '0'}</p></div>
        <div className="bg-panel p-3"><span className="text-muted">NO</span><p className="mt-1 text-down">{amount || '0'}</p></div>
      </div>
      {account.data ? <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs"><div><dt className="text-muted">Balance USDG</dt><dd className="mt-1 text-fg">{account.data.collateralBalance}</dd></div><div><dt className="text-muted">Balance YES</dt><dd className="mt-1 text-up">{account.data.yesBalance}</dd></div><div><dt className="text-muted">Balance NO</dt><dd className="mt-1 text-down">{account.data.noBalance}</dd></div></dl> : null}
      <p className="mt-3 text-xs leading-relaxed text-muted">{action === 'split' ? 'USDG is locked in the market vault. The resulting outcomes can be traded or supplied as liquidity.' : 'Equal YES and NO amounts are burned and the original USDG collateral is returned.'}</p>
      {message ? <p className="mt-3 text-sm text-muted">{message}</p> : null}
      <Button className="mt-4 w-full" variant="primary" disabled={busy || !amount || market.state === 'resolved'} onClick={() => void execute()}>{busy ? 'Confirming…' : wallet.account ? `${action === 'split' ? 'Review split' : 'Review merge'}` : 'Connect wallet'}</Button>
    </div>
  );
}
