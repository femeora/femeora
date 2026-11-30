import type { ApiPredictionMarket } from '@fomeora/types';
import Link from 'next/link';

import { ArrowRight } from '@/components/ui/icons';

import { PredictionMarketLogo } from './PredictionMarketLogo';

const formatProbability = (basisPoints: number) => `${(basisPoints / 100).toFixed(0)}%`;

export function PredictionMarketCreatedPost({ market }: { market: ApiPredictionMarket }) {
  return (
    <article className="border-b border-line px-gutter py-5">
      <div className="flex min-w-0 items-center gap-3">
        <PredictionMarketLogo logoUrl={market.logoUrl} question={market.question} />
        <div className="min-w-0">
          <p className="text-sm font-medium">Femeora Markets <span className="font-normal text-muted">· on-chain activity</span></p>
          <p className="mt-0.5 text-sm text-muted">New prediction market</p>
        </div>
      </div>

      <div className="mt-4 border border-line bg-panel/80 p-4">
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
        <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Link href={`/m/${market.id}?side=buyYes`} className="glass-control t-label inline-flex min-h-11 items-center justify-center text-up hover:border-line-strong">Buy YES</Link>
          <Link href={`/m/${market.id}?side=buyNo`} className="glass-control t-label inline-flex min-h-11 items-center justify-center text-down hover:border-line-strong">Buy NO</Link>
          <Link href={`/m/${market.id}`} className="t-label inline-flex min-h-11 items-center justify-center px-3 text-signal">View market <ArrowRight className="ml-2 size-4" aria-hidden="true" /></Link>
        </div>
      </div>
    </article>
  );
}
