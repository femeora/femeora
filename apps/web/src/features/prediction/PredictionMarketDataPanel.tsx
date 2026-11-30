'use client';

import {
  ApiPredictionCandlesSchema,
  ApiPredictionDepthSchema,
  ApiPredictionReferenceCandlesSchema,
  type ApiPredictionCandle,
  type ApiPredictionDepthLevel,
  type ApiPredictionMarket,
  type ApiPredictionReferenceCandles,
} from '@fomeora/types';
import { useEffect, useState } from 'react';

import { CandlestickChart, LineChart } from '@/components/ui/icons';
import { browserApiRequest } from '@/lib/api/client';

import { PredictionProbabilityChart, type PredictionChartCandle } from './PredictionProbabilityChart';

type Interval = '5m' | '15m' | '1h' | '4h';
type ChartMode = 'candles' | 'line';
type ChartSource = 'probability' | 'reference';

export function PredictionMarketDataPanel({ market }: { market: ApiPredictionMarket }) {
  const [interval, setInterval] = useState<Interval>('1h');
  const [chartMode, setChartMode] = useState<ChartMode>('candles');
  const [chartSource, setChartSource] = useState<ChartSource>('probability');
  const [candles, setCandles] = useState<ApiPredictionCandle[]>([]);
  const [reference, setReference] = useState<ApiPredictionReferenceCandles | null>(null);
  const [depth, setDepth] = useState<ApiPredictionDepthLevel[]>([]);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    const load = () => {
      setUnavailable(false);
      return Promise.all([
        browserApiRequest(`/v1/markets/${market.id}/candles?interval=${interval}`, ApiPredictionCandlesSchema),
        browserApiRequest(`/v1/markets/${market.id}/depth`, ApiPredictionDepthSchema),
        chartSource === 'reference'
          ? browserApiRequest(`/v1/markets/${market.id}/reference-candles?interval=${interval}`, ApiPredictionReferenceCandlesSchema)
          : Promise.resolve(null),
      ]).then(([candleResult, depthResult, referenceResult]) => {
        if (!active) return;
        setCandles(candleResult.data);
        setDepth(depthResult.data);
        if (referenceResult) setReference(referenceResult);
      }).catch(() => {
        if (active) setUnavailable(true);
      }).finally(() => {
        if (active) setLoading(false);
      });
    };
    setLoading(true);
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    const handleMarketUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ marketId?: string }>).detail;
      if (detail?.marketId === market.id) void load();
    };
    window.addEventListener('fomeora:prediction-market-updated', handleMarketUpdate);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('fomeora:prediction-market-updated', handleMarketUpdate);
    };
  }, [chartSource, interval, market.id]);

  const referenceCandles: PredictionChartCandle[] = (reference?.data ?? []).map(candle => ({
    time: candle.time,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: '0',
    trades: 0,
    synthetic: false,
    source: 'reference',
  }));
  const visibleCandles = chartSource === 'reference' ? referenceCandles : candles;
  const latest = chartSource === 'reference'
    ? referenceCandles.at(-1)?.close
    : candles.at(-1)?.close ?? market.probabilityBps / 100;
  const maximumDepth = Math.max(1, ...depth.map(level => Number(level.yes) + Number(level.collateral)));

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="glass p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div><h2 className="font-medium">{chartSource === 'probability' ? 'Probability chart' : `${reference?.symbol ?? 'Market'} ${reference?.metric === 'marketCap' ? 'market cap' : 'reference price'}`}</h2><p className="mt-1 t-label text-muted">{chartSource === 'probability' ? `YES · ${latest?.toFixed(2) ?? '—'}%` : `${reference?.sourceType === 'GECKOTERMINAL' ? 'GeckoTerminal' : reference?.sourceType ?? 'External market'}${reference?.stale ? ' · delayed' : ''} · resolution reference`}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex border border-line" aria-label="Chart data source">
              <button type="button" aria-pressed={chartSource === 'probability'} className={`min-h-9 px-3 t-label ${chartSource === 'probability' ? 'bg-white text-black' : 'text-muted'}`} onClick={() => setChartSource('probability')}>Probability</button>
              <button type="button" aria-pressed={chartSource === 'reference'} className={`min-h-9 border-l border-line px-3 t-label ${chartSource === 'reference' ? 'bg-white text-black' : 'text-muted'}`} onClick={() => setChartSource('reference')}>Reference</button>
            </div>
            <div className="flex border border-line" aria-label="Chart style">
              <button type="button" aria-pressed={chartMode === 'candles'} className={`inline-flex min-h-9 items-center gap-2 px-3 t-label ${chartMode === 'candles' ? 'bg-white text-black' : 'text-muted'}`} onClick={() => setChartMode('candles')}><CandlestickChart aria-hidden="true" className="size-4" />Candles</button>
              <button type="button" aria-pressed={chartMode === 'line'} className={`inline-flex min-h-9 items-center gap-2 border-l border-line px-3 t-label ${chartMode === 'line' ? 'bg-white text-black' : 'text-muted'}`} onClick={() => setChartMode('line')}><LineChart aria-hidden="true" className="size-4" />Line</button>
            </div>
            <div className="flex border border-line">
              {(['5m', '15m', '1h', '4h'] as const).map(value => <button key={value} type="button" className={`min-h-9 px-3 t-label ${interval === value ? 'bg-signal text-ink' : 'text-muted'}`} onClick={() => setInterval(value)}>{value.toUpperCase()}</button>)}
            </div>
          </div>
        </div>
        <div className="relative mt-4">
          <PredictionProbabilityChart candles={visibleCandles} mode={chartMode} interval={`${chartSource}:${interval}`} unit={chartSource === 'probability' ? 'probability' : 'usd'} />
          {loading ? <div className="pointer-events-none absolute inset-0 grid place-items-center bg-bg/50 text-sm text-muted">Loading on-chain trades…</div> : null}
          {unavailable ? <div className="absolute inset-x-0 bottom-3 z-10 text-center text-xs text-down">Market data is temporarily unavailable.</div> : null}
        </div>
        {chartSource === 'probability' && chartMode === 'line' ? <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted">
          <span className="inline-flex items-center gap-2"><span className="h-px w-5 border-t border-dashed border-muted" />Bootstrap / carried price</span>
          <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5 bg-signal" />Confirmed on-chain history</span>
          <span>Empty intervals keep the last confirmed probability with zero volume.</span>
        </div> : null}
        {chartSource === 'reference' && reference ? <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted"><span>External OHLC history used as the market resolution reference. Prediction trades are excluded.</span><a href={reference.sourceUrl} target="_blank" rel="noreferrer" className="text-fg underline underline-offset-4">Open source</a></div> : null}
      </div>
      <div className="glass p-5">
        <div className="border-b border-line pb-3"><h2 className="font-medium">Liquidity depth</h2><p className="mt-1 t-label text-muted">Around active probability</p></div>
        <div className="mt-3 grid grid-cols-[3rem_1fr_4.5rem] gap-2 t-label text-muted"><span>YES</span><span>Liquidity</span><span className="text-right">USDG</span></div>
        <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
          {depth.map(level => {
            const width = Math.max(2, ((Number(level.yes) + Number(level.collateral)) / maximumDepth) * 100);
            return <div key={level.binId} className={`relative grid grid-cols-[3rem_1fr_4.5rem] items-center gap-2 px-1 py-1.5 text-xs ${level.binId === market.activeBin ? 'text-signal' : 'text-muted'}`}><span>{level.probability.toFixed(1)}%</span><span className="relative h-3 bg-panel-2"><span className="absolute inset-y-0 left-0 bg-signal/30" style={{ width: `${width}%` }} /></span><span className="truncate text-right">{level.collateral}</span></div>;
          })}
          {!loading && depth.length === 0 ? <p className="py-8 text-center text-sm text-muted">No liquidity has been added near the active price.</p> : null}
        </div>
      </div>
    </div>
  );
}
