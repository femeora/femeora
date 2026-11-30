'use client';

import { ApiPredictionActionPreparationSchema, type ApiPredictionActionPreparation, type ApiPredictionMarket } from '@fomeora/types';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { keccak256, stringToHex } from 'viem';

import { friendlyErrorMessage } from '@/components/feedback/friendlyError';
import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/Button';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';

type Action = 'redeem' | 'propose' | 'revise' | 'dispute' | 'finalize' | 'fallbackInvalid';

export function PredictionResolutionPanel({ market }: { market: ApiPredictionMarket }) {
  const wallet = useWallet();
  const showResult = useToast(state => state.show);
  const router = useRouter();
  const [outcome, setOutcome] = useState<'yes' | 'no' | 'invalid'>('yes');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState<Action | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [governanceStatus, setGovernanceStatus] = useState<string | null>(null);
  const challengeEnded = market.resolution ? Date.now() >= Date.parse(market.resolution.challengeEndsAt) : false;
  const fallbackReady = Date.now() >= Date.parse(market.resolutionDeadline) + 30 * 24 * 60 * 60_000;

  const execute = async (action: Action) => {
    if (!wallet.account) return void wallet.connect();
    if (wallet.config && wallet.chainId !== wallet.config.chainId) return void wallet.switchNetwork();
    setBusy(action);
    setMessage(null);
    setGovernanceStatus(null);
    try {
      const evidenceHash = evidence.trim() ? keccak256(stringToHex(evidence.trim())) : undefined;
      const prepare = () => browserApiRequest(`/v1/markets/${market.id}/resolution/prepare`, ApiPredictionActionPreparationSchema, {
        method: 'POST', body: { walletAddress: wallet.account, action, outcome, evidenceHash },
      });
      let prepared: ApiPredictionActionPreparation = await prepare();
      if (prepared.governance?.stage === 'waiting') {
        setGovernanceStatus(`${prepared.governance.approvals} of ${prepared.governance.threshold} Safe approvals recorded. Another Safe owner must approve the same result and evidence.`);
        return;
      }
      let hash = await sendPreparedTransaction(prepared.transaction, wallet.account);
      let receipt = await waitForWalletReceipt(hash);
      if (receipt.status !== 'success') throw new Error('PREDICTION_RESOLUTION_ACTION_FAILED');
      if (prepared.governance?.stage === 'approve') {
        prepared = await prepare();
        if (prepared.governance?.stage === 'waiting') {
          setGovernanceStatus(`${prepared.governance.approvals} of ${prepared.governance.threshold} Safe approvals recorded. Share this exact outcome and evidence with another Safe owner.`);
          showResult('Your Safe approval is confirmed. Another Safe owner must approve the same outcome and evidence.', {
            title: 'Safe approval confirmed', tone: 'success', transactionHash: hash,
            ...(wallet.config ? { explorerUrl: wallet.config.explorerUrl } : {}),
          });
          return;
        }
        if (prepared.governance?.stage === 'execute') {
          hash = await sendPreparedTransaction(prepared.transaction, wallet.account);
          receipt = await waitForWalletReceipt(hash);
          if (receipt.status !== 'success') throw new Error('PREDICTION_RESOLUTION_ACTION_FAILED');
        }
      }
      showResult('The prediction market action is confirmed on Robinhood Chain.', {
        title: action === 'redeem' ? 'Redemption confirmed' : 'Resolution action confirmed',
        tone: 'success', transactionHash: hash,
        ...(wallet.config ? { explorerUrl: wallet.config.explorerUrl } : {}),
      });
      router.refresh();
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
          {market.state === 'closed' && !market.resolution ? <Button disabled={busy !== null || !evidence} onClick={() => void execute('propose')}>Propose outcome</Button> : null}
          {market.resolution && !market.resolution.revised && !challengeEnded ? <Button disabled={busy !== null || !evidence} onClick={() => void execute('revise')}>Revise once</Button> : null}
          {market.resolution && !challengeEnded ? <Button disabled={busy !== null || !evidence} onClick={() => void execute('dispute')}>Post dispute</Button> : null}
          {market.resolution && challengeEnded ? <Button variant="primary" disabled={busy !== null} onClick={() => void execute('finalize')}>Finalize outcome</Button> : null}
          {fallbackReady ? <Button disabled={busy !== null} onClick={() => void execute('fallbackInvalid')}>Resolve invalid · 50/50</Button> : null}
        </>}
      </div>
      {market.resolution ? <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm"><div><dt className="t-label text-muted">Challenge ends</dt><dd className="mt-1">{new Date(market.resolution.challengeEndsAt).toLocaleString()}</dd></div><div><dt className="t-label text-muted">Disputes</dt><dd className="mt-1">{market.resolution.disputeCount}</dd></div><div><dt className="t-label text-muted">Proposed outcome</dt><dd className="mt-1">{BigInt(market.resolution.payoutYesX18) === 1_000_000_000_000_000_000n ? 'YES' : BigInt(market.resolution.payoutYesX18) === 0n ? 'NO' : 'INVALID · 50/50'}</dd></div><div><dt className="t-label text-muted">Revision</dt><dd className="mt-1">{market.resolution.revised ? 'Used' : 'Available'}</dd></div></dl> : null}
      <p className="mt-3 text-xs leading-relaxed text-muted">Only the Resolution Safe may propose or revise. Anyone may dispute during the challenge window and finalize after it ends.</p>
      {governanceStatus ? <p className="mt-3 border border-signal/40 bg-signal/5 p-3 text-xs leading-relaxed text-signal">{governanceStatus}</p> : null}
      {message ? <p className="mt-3 text-sm text-muted">{message}</p> : null}
    </div>
  );
}
