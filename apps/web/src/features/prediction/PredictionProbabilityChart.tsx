'use client';

import type { ApiPredictionCandle } from '@fomeora/types';
import {
  ColorType,
  createChart,
  CrosshairMode,
  LineStyle,
  type CandlestickData,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { tokenColor } from '@/lib/theme';

type ChartMode = 'candles' | 'line';

export interface PredictionChartCandle {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: string;
  trades: number;
  synthetic: boolean;
  source: ApiPredictionCandle['source'] | 'reference';
}

interface Ohlcv {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: string;
  trades: number;
  source: PredictionChartCandle['source'];
}

interface PredictionChartHandles {
  chart: IChartApi;
  candles: ISeriesApi<'Candlestick'>;
  bootstrap: ISeriesApi<'Line'>;
  confirmed: ISeriesApi<'Line'>;
  volume: ISeriesApi<'Histogram'>;
}

export function PredictionProbabilityChart({
  candles,
  mode,
  interval,
  unit = 'probability',
}: {
  candles: readonly PredictionChartCandle[];
  mode: ChartMode;
  interval: string;
  unit?: 'probability' | 'usd';
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fittedKey = useRef<string | null>(null);
  const byTime = useRef(new Map<number, Ohlcv>());
  const [handles, setHandles] = useState<PredictionChartHandles | null>(null);
  const [hovered, setHovered] = useState<Ohlcv | null>(null);
  const formatValue = useCallback((value: number) => unit === 'probability'
    ? `${value.toFixed(2)}%`
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: value >= 100_000 ? 'compact' : 'standard', maximumFractionDigits: value >= 1 ? 2 : 8 }).format(value), [unit]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const grid = tokenColor('fg', 0.06);
    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: tokenColor('muted'),
        fontFamily: getComputedStyle(container).fontFamily,
        fontSize: 11,
      },
      grid: { vertLines: { color: grid }, horzLines: { color: grid } },
      rightPriceScale: {
        borderColor: tokenColor('fg', 0.12),
        scaleMargins: { top: 0.08, bottom: 0.22 },
        autoScale: true,
      },
      timeScale: {
        borderColor: tokenColor('fg', 0.12),
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
      },
      handleScroll: { vertTouchDrag: false },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: tokenColor('fg', 0.3), style: LineStyle.Dashed, labelBackgroundColor: tokenColor('panel-2') },
        horzLine: { color: tokenColor('fg', 0.3), style: LineStyle.Dashed, labelBackgroundColor: tokenColor('panel-2') },
      },
      localization: { priceFormatter: formatValue },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: tokenColor('up'),
      downColor: tokenColor('down'),
      wickUpColor: tokenColor('up'),
      wickDownColor: tokenColor('down'),
      borderVisible: false,
      priceLineColor: tokenColor('signal'),
      priceLineStyle: LineStyle.Dotted,
      priceFormat: { type: 'custom', formatter: formatValue, minMove: unit === 'probability' ? 0.01 : 0.00000001 },
    });
    const bootstrapSeries = chart.addLineSeries({
      color: tokenColor('muted', 0.55),
      lineStyle: LineStyle.Dashed,
      lineWidth: 1,
      lastValueVisible: false,
      priceLineVisible: false,
      priceFormat: { type: 'custom', formatter: formatValue, minMove: unit === 'probability' ? 0.01 : 0.00000001 },
    });
    const confirmedSeries = chart.addLineSeries({
      color: tokenColor('signal'),
      lineWidth: 2,
      priceLineColor: tokenColor('signal'),
      priceLineStyle: LineStyle.Dotted,
      priceFormat: { type: 'custom', formatter: formatValue, minMove: unit === 'probability' ? 0.01 : 0.00000001 },
    });
    const volumeSeries = chart.addHistogramSeries({
      priceScaleId: 'volume',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });

    const crosshair = (param: MouseEventParams) => {
      if (!param.time) return setHovered(null);
      setHovered(byTime.current.get(Number(param.time)) ?? null);
    };
    chart.subscribeCrosshairMove(crosshair);
    setHandles({ chart, candles: candleSeries, bootstrap: bootstrapSeries, confirmed: confirmedSeries, volume: volumeSeries });
    return () => {
      chart.unsubscribeCrosshairMove(crosshair);
      setHandles(null);
      chart.remove();
    };
  }, [formatValue, unit]);

  useEffect(() => {
    if (!handles) return;
    const nextByTime = new Map<number, Ohlcv>();
    const candleData: CandlestickData[] = candles.map(candle => {
      const time = Math.floor(new Date(candle.time).getTime() / 1_000) as UTCTimestamp;
      nextByTime.set(Number(time), candle);
      const neutral = tokenColor('muted', 0.45);
      return {
        time,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        ...(candle.synthetic ? { color: neutral, borderColor: neutral, wickColor: neutral } : {}),
      };
    });
    const allLines: LineData[] = candles.map(candle => ({
      time: Math.floor(new Date(candle.time).getTime() / 1_000) as UTCTimestamp,
      value: candle.close,
    }));
    const firstTrade = candles.findIndex(candle => candle.trades > 0);
    const confirmedLines = firstTrade < 0 ? [] : allLines.slice(Math.max(0, firstTrade - 1));
    const volumeData: HistogramData[] = candles.map(candle => ({
      time: Math.floor(new Date(candle.time).getTime() / 1_000) as UTCTimestamp,
      value: Number(candle.volume),
      color: candle.trades > 0 ? tokenColor(candle.close >= candle.open ? 'up' : 'down', 0.35) : tokenColor('muted', 0.08),
    }));

    byTime.current = nextByTime;
    handles.candles.setData(candleData);
    handles.bootstrap.setData(allLines);
    handles.confirmed.setData(confirmedLines);
    handles.volume.setData(volumeData);
    const viewKey = interval;
    if (candles.length && fittedKey.current !== viewKey) {
      handles.chart.timeScale().fitContent();
      fittedKey.current = viewKey;
    }
  }, [candles, handles, interval]);

  useEffect(() => {
    if (!handles) return;
    handles.candles.applyOptions({ visible: mode === 'candles' });
    handles.bootstrap.applyOptions({ visible: mode === 'line' });
    handles.confirmed.applyOptions({ visible: mode === 'line' });
  }, [handles, mode]);

  const latest = hovered ?? candles.at(-1) ?? null;
  return (
    <div className="relative h-72 overflow-hidden border border-line bg-panel-2/30 sm:h-80">
      {latest ? <div className="t-label pointer-events-none absolute left-3 top-2 z-10 flex flex-wrap gap-x-3 bg-panel/80 px-2 py-1 text-muted backdrop-blur-sm">
        <span>O <span className="text-fg">{formatValue(latest.open)}</span></span>
        <span>H <span className="text-fg">{formatValue(latest.high)}</span></span>
        <span>L <span className="text-fg">{formatValue(latest.low)}</span></span>
        <span>C <span className="text-fg">{formatValue(latest.close)}</span></span>
        {unit === 'probability' ? <span>VOL <span className="text-fg">{latest.volume} USDG</span></span> : null}
        <span className={latest.source === 'trade' ? 'text-signal' : 'text-faint'}>{latest.source === 'trade' ? 'ON-CHAIN' : latest.source.toUpperCase()}</span>
      </div> : null}
      <div ref={containerRef} className="h-full w-full font-mono" role="img" aria-label={`Interactive TradingView ${unit === 'probability' ? 'YES probability' : 'reference market'} ${mode} chart. Drag to pan, scroll or pinch to zoom.`} />
      {!candles.length ? <div className="absolute inset-0 grid place-items-center text-sm text-muted">Probability history will appear when market data is available.</div> : null}
    </div>
  );
}
