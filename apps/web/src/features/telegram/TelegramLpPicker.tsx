import type { ApiPoolScreener } from '@fomeora/types';
import Link from 'next/link';

import { BrandMark, Wordmark } from '@/components/ui/BrandMark';

export function TelegramLpPicker({
  pools,
  basePath = '/tg/lp',
  title = 'Create position',
  note = 'Highest 24h fee/TVL first. Fee/TVL is historical, not APY.',
}: {
  pools: ApiPoolScreener['data'];
  basePath?: string;
  title?: string;
  note?: string;
}) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-gutter py-8">
      <header className="flex items-center gap-3 border-b border-line pb-5">
        <BrandMark />
        <Wordmark />
        <span className="t-label ml-auto text-muted">{title}</span>
      </header>
      <h1 className="mt-6 text-2xl font-medium tracking-tight">Choose a pool</h1>
      <p className="mt-2 text-sm text-muted">{note}</p>
      <ul className="mt-5 flex flex-col gap-2">
        {pools.length === 0 ? <li className="text-muted">No pools are available yet.</li> : null}
        {pools.map(pool => (
          <li key={pool.address}>
            <Link
              href={`${basePath}?pool=${pool.address}`}
              className="glass flex min-h-11 items-center justify-between gap-3 rounded-[2px] border border-line p-3"
            >
              <span className="font-medium">{pool.pair}</span>
              <span className="t-label text-muted">
                {pool.type} · {pool.feeTvl24h === null ? 'n/a' : `${(Number(pool.feeTvl24h) * 100).toFixed(2)}%`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
