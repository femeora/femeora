'use client';

import type { ApiPredictionMarket } from '@fomeora/types';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { Tabs } from '@/components/ui/Tabs';

import { OutcomeVaultPanel } from './OutcomeVaultPanel';
import { PredictionLiquidityPanel } from './PredictionLiquidityPanel';
import { PredictionMarketDataPanel } from './PredictionMarketDataPanel';
import { PredictionPositions } from './PredictionPositions';
import { PredictionResolutionPanel } from './PredictionResolutionPanel';
import { PredictionTradePanel } from './PredictionTradePanel';

type MarketTab = 'market' | 'positions' | 'resolution';
type TransactionTab = 'trade' | 'sets' | 'liquidity';

const marketTabs = [
  { value: 'market', label: 'Market' },
  { value: 'positions', label: 'Positions' },
  { value: 'resolution', label: 'Resolution' },
] as const;

const transactionTabs = [
  { value: 'trade', label: 'Trade' },
  { value: 'sets', label: 'Complete sets' },
  { value: 'liquidity', label: 'Liquidity' },
] as const;

const utcDateTime = (value: string) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(value)) + ' UTC';

export function PredictionMarketTerminal({ market }: { market: ApiPredictionMarket }) {
  const searchParams = useSearchParams();
  const requestedSide = searchParams.get('side');
  const initialSide = requestedSide === 'buyNo' || requestedSide === 'sellYes' || requestedSide === 'sellNo' ? requestedSide : 'buyYes';
  const [marketTab, setMarketTab] = useState<MarketTab>('market');
  const [transactionTab, setTransactionTab] = useState<TransactionTab>('trade');
  const probability = market.probabilityBps / 100;

  return (
    <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <main className="min-w-0">
        <div className="glass p-5">
          <div className="flex items-end justify-between gap-4">
            <span className="t-label text-muted">NO {(100 - probability).toFixed(0)}%</span>
            <span className="t-label text-muted">YES {probability.toFixed(0)}%</span>
          </div>
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-panel-2">
            <div className="h-full bg-signal transition-[width]" style={{ width: `${probability}%` }} />
          </div>
        </div>

        <Tabs
          label="Prediction market information"
          items={marketTabs}
          value={marketTab}
          onChange={setMarketTab}
          className="mt-5"
          listClassName="glass overflow-x-auto px-5"
        >
          <div className="mt-5">
            {marketTab === 'market' ? (
              <div className="space-y-5">
                <PredictionMarketDataPanel market={market} />
                <section className="glass p-5">
                  <h2 className="font-medium">Market schedule</h2>
                  <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                    <div><dt className="t-label text-muted">Trading closes</dt><dd className="mt-1">{utcDateTime(market.tradingCloseTime)}</dd></div>
                    <div><dt className="t-label text-muted">Resolution deadline</dt><dd className="mt-1">{utcDateTime(market.resolutionDeadline)}</dd></div>
                  </dl>
                  <p className="mt-4 border-t border-line pt-4 text-sm leading-relaxed text-muted">
                    Trading, complete sets, and liquidity are independent market actions. Resolution becomes relevant only after trading closes.
                  </p>
                </section>
              </div>
            ) : null}
            {marketTab === 'positions' ? <PredictionPositions market={market} /> : null}
            {marketTab === 'resolution' ? <PredictionResolutionPanel market={market} /> : null}
          </div>
        </Tabs>
      </main>

      <aside className="glass min-w-0 xl:sticky xl:top-24">
        <Tabs
          label="Prediction market transactions"
          items={transactionTabs}
          value={transactionTab}
          onChange={setTransactionTab}
          listClassName="overflow-x-auto px-4"
        >
          {transactionTab === 'trade' ? <PredictionTradePanel market={market} embedded initialSide={initialSide} /> : null}
          {transactionTab === 'sets' ? <OutcomeVaultPanel market={market} embedded /> : null}
          {transactionTab === 'liquidity' ? <PredictionLiquidityPanel market={market} embedded /> : null}
        </Tabs>
      </aside>
    </div>
  );
}
