'use client';

import { ApiPredictionActionPreparationSchema, type ApiPredictionMarket } from '@fomeora/types';
import { keccak256, stringToHex } from 'viem';
import { useState } from 'react';

import { friendlyErrorMessage } from '@/components/feedback/friendlyError';
import { Button } from '@/components/ui/Button';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';

type Action = 'redeem' | 'propose' | 'revise' | 'dispute' | 'finalize';

export function PredictionResolutionPanel({ market }: { market: ApiPredictionMarket }) {
  const wallet = useWallet();
  const [outcome, setOutcome] = useState<'yes' | 'no' | 'invalid'>('yes');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState<Action | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const execute = async (action: Action) => {
    if (!wallet.account) return void wallet.connect();
    if (wallet.config && wallet.chainId !== wallet.config.chainId) return void wallet.switchNetwork();
    setBusy(action);
    setMessage(null);
    try {
      const evidenceHash = evidence.trim() ? keccak256(stringToHex(evidence.trim())) : undefined;
      const prepared = await browserApiRequest(`/v1/markets/${market.id}/resolution/prepare`, ApiPredictionActionPreparationSchema, {
        method: 'POST', body: { walletAddress: wallet.account, action, outcome, evidenceHash },
      });
      const hash = await sendPreparedTransaction(prepared.transaction, wallet.account);
      const receipt = await waitForWalletReceipt(hash);
      if (receipt.status !== 'success') throw new Error('PREDICTION_RESOLUTION_ACTION_FAILED');
      setMessage(`Confirmed · ${hash.slice(0, 10)}…`);
    } catch (cause) {
      setMessage(friendlyErrorMessage(cause instanceof Error ? cause.message : 'PREDICTION_RESOLUTION_ACTION_FAILED'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="glass p-5">
      <h2 className="font-medium">Resolution and redemption</h2>
      <div className="mt-4 grid grid-cols-3 gap-px bg-line">
        {(['yes', 'no', 'invalid'] as const).map(value => <button key={value} type="button" onClick={() => setOutcome(value)} className={`min-h-10 bg-panel text-sm uppercase ${outcome === value ? 'text-signal' : 'text-muted'}`}>{value}</button>)}
      </div>
      <label className="t-label mt-4 block text-muted">Evidence URL or dispute note</label>
      <input className="glass-control mt-2 min-h-11 w-full px-3" value={evidence} onChange={event => setEvidence(event.target.value)} placeholder="https://source.example/result" />
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        {market.state === 'resolved' ? <Button variant="primary" disabled={busy !== null} onClick={() => void execute('redeem')}>Redeem all outcomes</Button> : <>
          <Button disabled={busy !== null || !evidence} onClick={() => void execute('propose')}>Propose outcome</Button>
          <Button disabled={busy !== null || !evidence} onClick={() => void execute('revise')}>Revise once</Button>
          <Button disabled={busy !== null || !evidence} onClick={() => void execute('dispute')}>Post dispute</Button>
          <Button variant="primary" disabled={busy !== null} onClick={() => void execute('finalize')}>Finalize after challenge</Button>
        </>}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted">Only the Resolution Safe may propose or revise. Anyone may dispute during the challenge window and finalize after it ends.</p>
      {message ? <p className="mt-3 text-sm text-muted">{message}</p> : null}
    </div>
  );
}
