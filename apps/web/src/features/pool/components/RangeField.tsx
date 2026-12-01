'use client';

import { useEffect, useId, useState } from 'react';

import { formatPct } from '../model/format';

interface RangeFieldProps {
  label: 'Min' | 'Max';
  pct: number;
  /** Absolute value at this bound, already formatted in the chart unit. */
  valueLabel: string;
  sliderMin: number;
  sliderMax: number;
  /** Granularity in percent; 1 for whole percents, 0.01 for tight-bin stable pools. */
  unit?: number;
  onChange: (pct: number) => void;
}

/** One range bound: % from current price as a number input plus a slider, kept in sync. */
export function RangeField({
  label,
  pct,
  valueLabel,
  sliderMin,
  sliderMax,
  unit = 1,
  onChange,
}: RangeFieldProps) {
  const id = useId();
  const show = (value: number) => (unit < 1 ? value.toFixed(2) : String(Math.round(value)));
  const [input, setInput] = useState(show(pct));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setInput(show(pct));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, pct, unit]);

  const commit = () => {
    const next = unit < 1 ? Number.parseFloat(input) : Number.parseInt(input, 10);
    setEditing(false);
    if (Number.isFinite(next)) onChange(next);
    else setInput(show(pct));
  };

  return (
    <div className="glass flex flex-col gap-2 rounded-[2px] p-3">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="t-label text-muted">
          {label} · % from price
        </label>
        <span className="font-mono text-[0.8125rem] tabular-nums">{valueLabel}</span>
      </div>
      <div className="flex items-center gap-3">
        <input
          id={id}
          type="number"
          inputMode={unit < 1 ? 'decimal' : 'numeric'}
          step={unit}
          value={input}
          onFocus={event => {
            setEditing(true);
            event.currentTarget.select();
          }}
          onChange={event => {
            const pattern = unit < 1 ? /^-?\d*\.?\d{0,2}$/ : /^-?\d*$/;
            if (pattern.test(event.target.value)) setInput(event.target.value);
          }}
          onBlur={commit}
          onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') {
              setInput(show(pct));
              event.currentTarget.blur();
            }
          }}
          className="glass-control w-20 rounded-[2px] px-2 py-2 font-mono text-sm tabular-nums"
        />
        <input
          type="range"
          aria-label={`${label} slider`}
          aria-valuetext={formatPct(pct, unit < 1 ? 2 : 0)}
          min={sliderMin}
          max={sliderMax}
          step={unit}
          value={Math.min(sliderMax, Math.max(sliderMin, unit < 1 ? pct : Math.round(pct)))}
          onChange={event => onChange(unit < 1 ? Number.parseFloat(event.target.value) : Number.parseInt(event.target.value, 10))}
          className="h-11 flex-1 accent-[rgb(var(--signal))]"
        />
      </div>
    </div>
  );
}
