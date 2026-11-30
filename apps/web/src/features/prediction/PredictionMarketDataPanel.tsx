'use client';

import {
  ApiPredictionCandlesSchema,
  ApiPredictionDepthSchema,
  type ApiPredictionCandle,
  type ApiPredictionDepthLevel,
  type ApiPredictionMarket,
} from '@fomeora/types';
import { useEffect, useMemo, useState } from 'react';

import { CandlestickChart, LineChart } from '@/components/ui/icons';
import { browserApiRequest } from '@/lib/api/client';

type Interval = '5m' | '15m' | '1h' | '4h';
type ChartMode = 'candles' | 'line';

export function PredictionMarketDataPanel({ market }: { market: ApiPredictionMarket }) {
  const [interval, setInterval] = useState<Interval>('1h');
  const [chartMode, setChartMode] = useState<ChartMode>('candles');
  const [candles, setCandles] = useState<ApiPredictionCandle[]>([]);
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
      ]).then(([candleResult, depthResult]) => {
        if (!active) return;
        setCandles(candleResult.data);
        setDepth(depthResult.data);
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
  }, [interval, market.id]);

  const chart = useMemo(() => {
    if (!candles.length) return { all: '', confirmed: '', coordinates: [] };
    const coordinates = candles.map((candle, index) => ({
      x: candles.length === 1 ? 50 : (index / (candles.length - 1)) * 100,
      y: 100 - candle.close,
      candle,
    }));
    const firstTrade = coordinates.findIndex(point => point.candle.trades > 0);
    const all = coordinates.map(point => `${point.x},${point.y}`).join(' ');
    const confirmed = firstTrade < 0
      ? ''
      : coordinates.slice(Math.max(0, firstTrade - 1)).map(point => `${point.x},${point.y}`).join(' ');
    return { all, confirmed, coordinates };
  }, [candles]);
  const latest = candles.at(-1)?.close ?? market.probabilityBps / 100;
  const maximumDepth = Math.max(1, ...depth.map(level => Number(level.yes) + Number(level.collateral)));

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="glass p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div><h2 className="font-medium">Probability chart</h2><p className="mt-1 t-label text-muted">YES · {latest.toFixed(2)}%</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex border border-line" aria-label="Chart style">
              <button type="button" aria-pressed={chartMode === 'candles'} className={`inline-flex min-h-9 items-center gap-2 px-3 t-label ${chartMode === 'candles' ? 'bg-white text-black' : 'text-muted'}`} onClick={() => setChartMode('candles')}><CandlestickChart aria-hidden="true" className="size-4" />Candles</button>
              <button type="button" aria-pressed={chartMode === 'line'} className={`inline-flex min-h-9 items-center gap-2 border-l border-line px-3 t-label ${chartMode === 'line' ? 'bg-white text-black' : 'text-muted'}`} onClick={() => setChartMode('line')}><LineChart aria-hidden="true" className="size-4" />Line</button>
            </div>
            <div className="flex border border-line">
              {(['5m', '15m', '1h', '4h'] as const).map(value => <button key={value} type="button" className={`min-h-9 px-3 t-label ${interval === value ? 'bg-signal text-ink' : 'text-muted'}`} onClick={() => setInterval(value)}>{value.toUpperCase()}</button>)}
            </div>
          </div>
        </div>
        <div className="relative mt-4 h-64 overflow-hidden border border-line bg-panel-2/30">
          {[0, 25, 50, 75, 100].map(value => <div key={value} className="absolute inset-x-0 border-t border-line/60" style={{ top: `${100 - value}%` }}><span className="absolute right-2 -translate-y-full bg-panel px-1 text-[10px] text-muted">{value}%</span></div>)}
          {chart.all ? <svg aria-label={`YES probability ${chartMode} chart`} className="absolute inset-0 size-full overflow-visible" preserveAspectRatio="none" viewBox="0 0 100 100">
            {chartMode === 'line' ? <>
              <polyline fill="none" points={chart.all} stroke="currentColor" strokeDasharray="3 3" strokeWidth="1" vectorEffect="non-scaling-stroke" className="text-muted/60" />
              {chart.confirmed ? <polyline fill="none" points={chart.confirmed} stroke="currentColor" strokeWidth="1.4" vectorEffect="non-scaling-stroke" className="text-signal" /> : null}
              {chart.coordinates.filter(point => point.candle.trades > 0).map(point => <circle key={`${point.x}-${point.candle.time}`} cx={point.x} cy={point.y} r="1.5" vectorEffect="non-scaling-stroke" className="fill-signal stroke-panel" strokeWidth="1"><title>{`${new Date(point.candle.time).toLocaleString()} · ${point.candle.close.toFixed(2)}% · ${point.candle.trades} trade${point.candle.trades === 1 ? '' : 's'} · ${point.candle.volume} USDG`}</title></circle>)}
            </> : chart.coordinates.map((point, index) => {
              const candle = point.candle;
              const x = point.x;
              const width = Math.min(2.5, 72 / chart.coordinates.length);
              const bodyTop = 100 - Math.max(candle.open, candle.close);
              const bodyBottom = 100 - Math.min(candle.open, candle.close);
              const bodyHeight = Math.max(0.65, bodyBottom - bodyTop);
              const rising = candle.close >= candle.open;
              const color = candle.synthetic ? 'text-muted/50' : rising ? 'text-signal' : 'text-down';
              const label = `${new Date(candle.time).toLocaleString()} · O ${candle.open.toFixed(2)}% · H ${candle.high.toFixed(2)}% · L ${candle.low.toFixed(2)}% · C ${candle.close.toFixed(2)}% · ${candle.trades} trade${candle.trades === 1 ? '' : 's'} · ${candle.volume} USDG${candle.synthetic ? ' · carried price' : ' · on-chain'}`;
              return <g key={`${candle.time}-${index}`} className={color}>
                <line x1={x} x2={x} y1={100 - candle.high} y2={100 - candle.low} stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                <rect x={x - width / 2} y={bodyTop} width={width} height={bodyHeight} fill={rising ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke"><title>{label}</title></rect>
              </g>;
            })}
          </svg> : null}
          {!loading && !chart.all ? <div className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-muted">Probability history will appear when market data is available.</div> : null}
          {loading ? <div className="absolute inset-0 grid place-items-center text-sm text-muted">Loading on-chain trades…</div> : null}
          {unavailable ? <div className="absolute inset-x-0 bottom-3 text-center text-xs text-down">Market data is temporarily unavailable.</div> : null}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted">
          <span className="inline-flex items-center gap-2"><span className="h-px w-5 border-t border-dashed border-muted" />Bootstrap / carried price</span>
          <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5 bg-signal" />Confirmed on-chain history</span>
          <span>Empty intervals keep the last confirmed probability with zero volume.</span>
        </div>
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
