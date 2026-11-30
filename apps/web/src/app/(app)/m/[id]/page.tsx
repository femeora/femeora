import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PredictionMarketLogo } from '@/features/prediction/PredictionMarketLogo';
import { PredictionMarketTerminal } from '@/features/prediction/PredictionMarketTerminal';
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
          <div className="flex max-w-3xl items-start gap-4">
            <PredictionMarketLogo logoUrl={market.logoUrl} question={market.question} className="mt-1 size-12" />
            <div>
            <p className="t-label text-signal">Prediction market #{market.id} · {market.state}</p>
            <h1 className="mt-2 text-2xl font-medium leading-tight md:text-3xl">{market.question}</h1>
            {market.symbol ? <p className="t-label mt-2 text-muted">{market.symbol}</p> : null}
            </div>
          </div>
          <div className="text-right">
            <p className="t-label text-muted">YES probability</p>
            <p className="mt-1 text-4xl font-medium">{probability.toFixed(0)}%</p>
          </div>
        </div>
      </header>
      <PredictionMarketTerminal market={market} />
    </section>
  );
}
