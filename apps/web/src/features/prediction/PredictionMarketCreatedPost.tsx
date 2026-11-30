import type { ApiPredictionMarket } from '@fomeora/types';
import Link from 'next/link';

import { ArrowRight } from '@/components/ui/icons';

const formatProbability = (basisPoints: number) => `${(basisPoints / 100).toFixed(0)}%`;

export function PredictionMarketCreatedPost({ market }: { market: ApiPredictionMarket }) {
  return (
    <article className="border-b border-line px-gutter py-5">
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-panel-2 text-lg" aria-hidden="true">
          ◇
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium">Femeora Markets <span className="font-normal text-muted">· on-chain activity</span></p>
          <p className="mt-0.5 text-sm text-muted">New prediction market</p>
        </div>
      </div>

      <Link
        href={`/m/${market.id}`}
        className="mt-4 block border border-line bg-panel/80 p-4 transition-colors hover:border-line-strong"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="t-label text-signal">DLMM prediction market</p>
            <h2 className="mt-2 text-base font-medium leading-snug">{market.question}</h2>
          </div>
          <span className="t-label shrink-0 border border-line px-2 py-1 text-muted">{market.state}</span>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-px bg-line text-sm">
          <div className="bg-panel p-3"><span className="t-label block text-muted">YES</span><strong className="mt-1 block font-medium text-up">{formatProbability(market.probabilityBps)}</strong></div>
          <div className="bg-panel p-3"><span className="t-label block text-muted">NO</span><strong className="mt-1 block font-medium text-down">{formatProbability(10_000 - market.probabilityBps)}</strong></div>
          <div className="bg-panel p-3"><span className="t-label block text-muted">Closes</span><strong className="mt-1 block truncate font-medium">{new Date(market.tradingCloseTime).toLocaleDateString()}</strong></div>
        </div>
        <span className="t-label mt-4 flex items-center justify-end text-signal">Open market <ArrowRight className="ml-2 size-4" aria-hidden="true" /></span>
      </Link>
    </article>
  );
}
