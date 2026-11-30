import type { Metadata } from 'next';
import Link from 'next/link';

import { ButtonLink } from '@/components/ui/ButtonLink';
import { ArrowRight } from '@/components/ui/icons';
import { PredictionMarketLogo } from '@/features/prediction/PredictionMarketLogo';
import { getPredictionMarkets } from '@/lib/api/server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Prediction markets · Femeora',
  description: 'Trade bounded YES and NO probabilities through Femeora linear-bin liquidity.',
};

export default async function MarketsPage() {
  const result = await getPredictionMarkets().catch(() => null);
  return (
    <section className="px-gutter py-8">
      <header className="flex flex-wrap items-end justify-between gap-5 border-b border-line pb-6">
        <div><p className="t-label text-signal">DLMM prediction markets · mainnet</p>
          <h1 className="mt-2 text-3xl font-medium tracking-tight">Markets priced as probabilities</h1>
          <p className="mt-2 max-w-2xl text-muted">One linear liquidity book powers both YES and NO. Prices remain bounded from 1% to 99%, with trading closed before the outcome becomes knowable.</p>
        </div>
        <ButtonLink href="/markets/create" variant="primary">Create market</ButtonLink>
      </header>

      {!result ? (
        <div className="glass mt-6 p-6">
          <p className="t-label text-signal">Mainnet deployment pending</p>
          <p className="mt-2 text-muted">
            The market interface is ready to connect when the audited prediction factory is configured.
          </p>
        </div>
      ) : result.data.length ? (
        <ul className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {result.data.map(market => (
            <li key={market.id}>
              <Link href={`/m/${market.id}`} className="glass block min-h-52 p-5 transition-colors hover:border-line-strong">
                <div className="flex items-start justify-between gap-4">
                  <span className="flex items-center gap-3"><PredictionMarketLogo logoUrl={market.logoUrl} question={market.question} /><span className="t-label text-muted">{market.symbol ?? `Market #${market.id}`}</span></span>
                  <span className={`t-label ${market.state === 'trading' ? 'text-up' : 'text-muted'}`}>{market.state}</span>
                </div>
                <h2 className="mt-4 text-lg font-medium leading-snug">{market.question}</h2>
                <div className="mt-6 flex items-end justify-between border-t border-line pt-4">
                  <div>
                    <p className="t-label text-muted">YES probability</p>
                    <p className="mt-1 text-2xl font-medium">{(market.probabilityBps / 100).toFixed(0)}%</p>
                  </div>
                  <span className="t-label inline-flex items-center gap-2 text-fg">Open market <ArrowRight aria-hidden="true" className="size-4" /></span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="glass mt-6 p-6 text-muted">No mainnet prediction markets have been created yet.</div>
      )}
    </section>
  );
}
