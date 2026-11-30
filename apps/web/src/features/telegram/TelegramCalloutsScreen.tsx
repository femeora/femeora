'use client';

import Link from 'next/link';
import { useEffect } from 'react';

import { Toaster } from '@/components/feedback/Toaster';
import { BrandMark, Wordmark } from '@/components/ui/BrandMark';
import { CalloutPost } from '@/features/callouts/components/CalloutPost';
import { TailSheet } from '@/features/callouts/components/TailSheet';
import { useCallouts } from '@/features/callouts/store';
import type { Callout } from '@/features/callouts/model/callout';
import { SignInSheet } from '@/features/session/SignInSheet';
import { useRehydrateStores } from '@/features/session/useRehydrateStores';

interface TelegramWebApp {
  ready: () => void;
  expand: () => void;
}

/** Pool callouts inside the Telegram Mini App. Tail opens the same crowding-aware sheet as the web app. */
export function TelegramCalloutsScreen({ poolAddress, callouts, tailId = null }: { poolAddress: string; callouts: Callout[]; tailId?: string | null }) {
  useRehydrateStores();

  useEffect(() => {
    const webApp = (window as unknown as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
    webApp?.ready();
    webApp?.expand();
  }, []);

  useEffect(() => {
    const target = tailId ? callouts.find(callout => callout.id === tailId) : undefined;
    if (target) useCallouts.getState().openTail(target);
  }, [tailId, callouts]);

  const pair = callouts[0] ? `${callouts[0].pool.base} / ${callouts[0].pool.quote}` : null;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
      <header className="flex items-center gap-3 border-b border-line px-gutter py-4">
        <BrandMark />
        <Wordmark />
        <span className="t-label ml-auto text-muted">Callouts</span>
      </header>
      <section className="border-b border-line px-gutter py-5">
        <p className="t-label text-signal">Proof-backed callouts</p>
        <h1 className="mt-1 text-2xl font-medium tracking-tight">{pair ?? 'No callouts yet'}</h1>
        <p className="t-label mt-1 break-all text-muted">{poolAddress}</p>
        <Link href={`/tg/lp?pool=${poolAddress}`} className="t-label mt-3 inline-flex min-h-11 items-center text-signal underline underline-offset-4">
          Create your own position
        </Link>
      </section>
      {callouts.length === 0 ? (
        <p className="px-gutter py-8 text-muted">No one has posted a callout for this pool yet.</p>
      ) : (
        callouts.map(callout => <CalloutPost key={callout.id} callout={callout} />)
      )}
      <TailSheet />
      <SignInSheet />
      <Toaster />
    </main>
  );
}
