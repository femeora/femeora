import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PredictionTradePanel } from '@/features/prediction/PredictionTradePanel';
import { PredictionLiquidityPanel } from '@/features/prediction/PredictionLiquidityPanel';
import { PredictionResolutionPanel } from '@/features/prediction/PredictionResolutionPanel';
import { getPredictionMarket } from '@/lib/api/server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Prediction market · Femeora' };

export default async function PredictionMarketPage({ params }: { params: { id: string } }) {
  const market = await getPredictionMarket(params.id).catch(() => null);
  if (!market) notFound();
  const probability = market.probabilityBps / 100;
  return (
    <section className="px-gutter py-7">
      <header className="border-b border-line pb-6">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="t-label text-signal">Prediction market #{market.id} · {market.state}</p>
            <h1 className="mt-2 text-2xl font-medium leading-tight md:text-3xl">{market.question}</h1>
          </div>
          <div className="text-right">
            <p className="t-label text-muted">YES probability</p>
            <p className="mt-1 text-4xl font-medium">{probability.toFixed(0)}%</p>
          </div>
        </div>
      </header>
      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          <div className="glass p-5">
            <div className="flex items-end justify-between gap-4">
              <span className="t-label text-muted">NO {(100 - probability).toFixed(0)}%</span>
              <span className="t-label text-muted">YES {probability.toFixed(0)}%</span>
            </div>
            <div className="mt-3 h-3 overflow-hidden rounded-full bg-panel-2">
              <div className="h-full bg-signal transition-[width]" style={{ width: `${probability}%` }} />
            </div>
          </div>
          <PredictionResolutionPanel market={market} />
          <PredictionLiquidityPanel market={market} />
          <div className="glass min-h-80 p-5">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h2 className="font-medium">Probability chart</h2>
              <span className="t-label text-muted">On-chain swaps</span>
            </div>
            <div className="flex min-h-64 items-center justify-center text-center text-muted">
              Candles will appear automatically after indexed mainnet trades.
            </div>
          </div>
          <div className="glass p-5">
            <h2 className="font-medium">Resolution</h2>
            <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
              <div><dt className="t-label text-muted">Trading closes</dt><dd className="mt-1">{new Date(market.tradingCloseTime).toLocaleString()}</dd></div>
              <div><dt className="t-label text-muted">Resolution deadline</dt><dd className="mt-1">{new Date(market.resolutionDeadline).toLocaleString()}</dd></div>
            </dl>
            <p className="mt-4 border-t border-line pt-4 text-sm leading-relaxed text-muted">
              Trading closes before the result becomes knowable. Resolution uses a public challenge window;
              unresolved markets fall back to a 50/50 payout after the configured safety delay.
            </p>
          </div>
        </div>
        <PredictionTradePanel market={market} />
      </div>
    </section>
  );
}
