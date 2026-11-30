'use client';

import { ApiPredictionPositionListSchema, type ApiPredictionMarket } from '@fomeora/types';

import { useWallet } from '@/features/wallet/store';
import { useApiResource } from '@/lib/api/useApiResource';

export function PredictionPositions({ market }: { market: ApiPredictionMarket }) {
  const account = useWallet(state => state.account);
  const positions = useApiResource(
    account ? `/v1/markets/${market.id}/positions/${account}` : null,
    ApiPredictionPositionListSchema,
  );
  return (
    <section className="glass p-5">
      <div className="flex items-center justify-between gap-4 border-b border-line pb-3">
        <h2 className="font-medium">Your positions</h2>
        <span className="t-label text-muted">{positions.data?.data.length ?? 0}</span>
      </div>
      {!account ? <p className="py-6 text-sm text-muted">Connect a wallet to view prediction LP positions.</p> : positions.isLoading ? <p className="py-6 text-sm text-muted">Loading positions…</p> : positions.error ? <p className="py-6 text-sm text-down">Positions are temporarily unavailable.</p> : positions.data?.data.length ? <div className="divide-y divide-line">
        {positions.data.data.map(position => <article key={position.id} className="grid gap-4 py-4 sm:grid-cols-[1fr_auto] sm:items-center">
          <div><div className="flex flex-wrap items-center gap-2"><strong className="font-medium">Position #{position.id}</strong><span className={`t-label border px-2 py-1 ${position.open ? 'border-up/40 text-up' : 'border-line text-muted'}`}>{position.open ? 'Open' : 'Closed'}</span>{position.sourcePositionId ? <span className="t-label border border-signal/40 px-2 py-1 text-signal">Tail of #{position.sourcePositionId}</span> : null}</div><p className="mt-2 text-sm text-muted">{position.lowerBin}% → {position.upperBin}% · {position.upperBin - position.lowerBin + 1} bins</p></div>
          <div className="flex gap-2"><button type="button" disabled={!position.open} className="glass-control t-label min-h-10 px-3 disabled:opacity-40">Post as callout</button></div>
        </article>)}
      </div> : <p className="py-6 text-sm text-muted">No prediction LP positions for this wallet.</p>}
    </section>
  );
}
