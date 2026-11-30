'use client';

import { ApiPredictionPositionListSchema, type ApiPredictionMarket } from '@fomeora/types';
import { useState } from 'react';
import { z } from 'zod';

import { ArrowRight } from '@/components/ui/icons';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';
import { useApiResource } from '@/lib/api/useApiResource';

export function PredictionPositions({ market }: { market: ApiPredictionMarket }) {
  const account = useWallet(state => state.account);
  const positions = useApiResource(
    account ? `/v1/markets/${market.id}/positions/${account}` : null,
    ApiPredictionPositionListSchema,
  );
  const [composing, setComposing] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const post = async (positionId: string) => {
    setMessage(null);
    try {
      await browserApiRequest(`/v1/markets/${market.id}/prediction-callouts`, z.object({ id: z.string().uuid() }), { method: 'POST', body: { positionId, caption, showSize: true } });
      setMessage('Callout posted to Feed.'); setComposing(null); setCaption('');
    } catch { setMessage('Callout could not be posted. Sign in with X and verify this wallet.'); }
  };
  return (
    <section className="glass p-5">
      <div className="flex items-center justify-between gap-4 border-b border-line pb-3">
        <h2 className="font-medium">Your positions</h2>
        <span className="t-label text-muted">{positions.data?.data.length ?? 0}</span>
      </div>
      {!account ? <p className="py-6 text-sm text-muted">Connect a wallet to view prediction LP positions.</p> : positions.isLoading ? <p className="py-6 text-sm text-muted">Loading positions…</p> : positions.error ? <p className="py-6 text-sm text-down">Positions are temporarily unavailable.</p> : positions.data?.data.length ? <div className="divide-y divide-line">
        {positions.data.data.map(position => <article key={position.id} className="grid gap-4 py-4 sm:grid-cols-[1fr_auto] sm:items-center">
          <div><div className="flex flex-wrap items-center gap-2"><strong className="font-medium">Position #{position.id}</strong><span className={`t-label border px-2 py-1 ${position.open ? 'border-up/40 text-up' : 'border-line text-muted'}`}>{position.open ? 'Open' : 'Closed'}</span>{position.sourcePositionId ? <span className="t-label border border-signal/40 px-2 py-1 text-signal">Tail of #{position.sourcePositionId}</span> : null}</div><p className="mt-2 inline-flex items-center gap-2 text-sm text-muted"><span>{position.lowerBin}%</span><ArrowRight aria-hidden="true" className="size-4" /><span>{position.upperBin}%</span><span>· {position.upperBin - position.lowerBin + 1} bins</span></p></div>
          <div className="flex gap-2"><button type="button" disabled={!position.open} onClick={() => setComposing(position.id)} className="glass-control t-label min-h-10 px-3 disabled:opacity-40">Post as callout</button></div>
          {composing === position.id ? <div className="sm:col-span-2"><textarea className="glass-control min-h-24 w-full p-3" maxLength={280} value={caption} onChange={event => setCaption(event.target.value)} placeholder="Share your view of this probability range"/><div className="mt-2 flex justify-end gap-2"><button className="min-h-10 px-3 text-muted" onClick={() => setComposing(null)}>Cancel</button><button className="glass-control t-label min-h-10 px-3" onClick={() => void post(position.id)}>Post callout</button></div></div> : null}
        </article>)}
      </div> : <p className="py-6 text-sm text-muted">No prediction LP positions for this wallet.</p>}
      {message ? <p className="mt-3 text-sm text-muted">{message}</p> : null}
    </section>
  );
}
