import type { Metadata } from 'next';

import { apiPoolToPool } from '@/features/pool/model/live';
import { TelegramLpPicker } from '@/features/telegram/TelegramLpPicker';
import { TelegramLpScreen } from '@/features/telegram/TelegramLpScreen';
import { FomeoraApiError, getPool, getPoolCandles, getPoolScreener, getPoolStats } from '@/lib/api/server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Create position · Femeora' };

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-3 px-gutter py-10">
      <h1 className="text-2xl font-medium tracking-tight">{title}</h1>
      <p className="text-muted">{body}</p>
    </main>
  );
}

export default async function TelegramLpPage({ searchParams }: { searchParams: { pool?: string } }) {
  const address = searchParams.pool?.trim().toLowerCase();
  if (!address) {
    try {
      const screener = await getPoolScreener({ preset: 'hot_fees', limit: '10' });
      return <TelegramLpPicker pools={screener.data} />;
    } catch {
      return <Message title="Pools unavailable" body="Pool data could not be loaded. Please try again shortly." />;
    }
  }
  if (!ADDRESS.test(address)) {
    return <Message title="Invalid pool" body="The pool address in this link is not valid." />;
  }
  try {
    const detail = await getPool(address);
    const [stats, reference, indexed] = await Promise.all([
      getPoolStats(address).catch(() => undefined),
      getPoolCandles(address, '15m', 1, 'reference').catch(() => ({ data: [] })),
      getPoolCandles(address, '15m', 1, 'pool').catch(() => ({ data: [] })),
    ]);
    const latest = reference.data.at(-1) ?? indexed.data.at(-1);
    return <TelegramLpScreen pool={apiPoolToPool(detail, latest, stats)} />;
  } catch (error) {
    if (error instanceof FomeoraApiError && error.status === 404) {
      return <Message title="Pool not found" body="This pool does not exist on the active network." />;
    }
    return <Message title="Pool unavailable" body="Pool data could not be loaded. Femeora never substitutes simulated data." />;
  }
}
