import type { Metadata } from 'next';

import { apiFeedCalloutToCallout } from '@/features/callouts/model/fromApi';
import { TelegramCalloutsScreen } from '@/features/telegram/TelegramCalloutsScreen';
import { TelegramLpPicker } from '@/features/telegram/TelegramLpPicker';
import { FomeoraApiError, getCallout, getPool, getPoolAssets, getPoolCallouts, getPoolScreener } from '@/lib/api/server';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Callouts · Femeora' };

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;

function Message({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-3 px-gutter py-10">
      <h1 className="text-2xl font-medium tracking-tight">{title}</h1>
      <p className="text-muted">{body}</p>
    </main>
  );
}

export default async function TelegramCalloutsPage({ searchParams }: { searchParams: { pool?: string; tail?: string } }) {
  const address = searchParams.pool?.trim().toLowerCase();
  if (!address) {
    try {
      const screener = await getPoolScreener({ preset: 'most_called', limit: '10' });
      return (
        <TelegramLpPicker
          pools={screener.data}
          basePath="/tg/callouts"
          title="Callouts"
          note="Pools with the most callouts in the last 24 hours."
        />
      );
    } catch {
      return <Message title="Callouts unavailable" body="Pool data could not be loaded. Please try again shortly." />;
    }
  }
  if (!ADDRESS.test(address)) {
    return <Message title="Invalid pool" body="The pool address in this link is not valid." />;
  }
  try {
    const [detail, callouts, assets] = await Promise.all([
      getPool(address),
      getPoolCallouts(address, 20),
      getPoolAssets().catch(() => ({ data: [] })),
    ]);
    const assetMap = new Map(assets.data.map(asset => [asset.address.toLowerCase(), asset]));
    const now = new Date();
    const tailTarget = searchParams.tail && /^[0-9a-f-]{36}$/i.test(searchParams.tail) ? searchParams.tail.toLowerCase() : null;
    // A deep-linked callout may be older than the latest 20; make sure it is in the list so Tail can open it.
    let listed = callouts.data;
    if (tailTarget && !listed.some(callout => callout.id === tailTarget)) {
      const extra = await getCallout(tailTarget).catch(() => null);
      if (extra && extra.pool.address.toLowerCase() === detail.address.toLowerCase()) listed = [extra, ...listed];
    }
    return (
      <TelegramCalloutsScreen
        poolAddress={detail.address}
        callouts={listed.map(callout => apiFeedCalloutToCallout(callout, now, assetMap))}
        tailId={tailTarget}
      />
    );
  } catch (error) {
    if (error instanceof FomeoraApiError && error.status === 404) {
      return <Message title="Pool not found" body="This pool does not exist on the active network." />;
    }
    return <Message title="Callouts unavailable" body="Callouts could not be loaded. Femeora never substitutes simulated data." />;
  }
}
