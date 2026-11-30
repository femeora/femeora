'use client';

import { useEffect } from 'react';

import { Toaster } from '@/components/feedback/Toaster';
import { BrandMark, Wordmark } from '@/components/ui/BrandMark';
import { CreatePositionForm } from '@/features/pool/components/CreatePositionForm';
import { usePositionDraft } from '@/features/pool/hooks/usePositionDraft';
import type { Pool } from '@/features/pool/model/pool';
import { SignInSheet } from '@/features/session/SignInSheet';
import { useSession } from '@/features/session/store';
import { useRehydrateStores } from '@/features/session/useRehydrateStores';
import { useWallet } from '@/features/wallet/store';

interface TelegramWebApp {
  ready: () => void;
  expand: () => void;
}

/** Create-position wizard for the Telegram Mini App. It reuses the web form, quote and signing flow unchanged. */
export function TelegramLpScreen({ pool }: { pool: Pool }) {
  useRehydrateStores();
  const position = usePositionDraft(pool);
  const { account } = useWallet();
  const { user } = useSession();

  useEffect(() => {
    const webApp = (window as unknown as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
    webApp?.ready();
    webApp?.expand();
  }, []);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-5 px-gutter py-6">
      <header className="flex items-center gap-3 border-b border-line pb-4">
        <BrandMark />
        <Wordmark />
        <span className="t-label ml-auto text-muted">Create position</span>
      </header>
      <section>
        <h1 className="text-2xl font-medium tracking-tight">{pool.base}/{pool.quote}</h1>
        <p className="t-label mt-1 break-all text-muted">{pool.address}</p>
        {!account ? (
          <p className="mt-2 text-sm text-muted">
            Connect your own wallet to sign. Femeora never holds your keys{user ? '' : ' and you can sign in later to post a callout'}.
          </p>
        ) : null}
      </section>
      <CreatePositionForm pool={pool} unit="price" position={position} />
      <SignInSheet />
      <Toaster />
    </main>
  );
}
