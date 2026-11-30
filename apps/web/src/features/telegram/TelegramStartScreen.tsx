'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';

import { useToast } from '@/components/feedback/toast';
import { Toaster } from '@/components/feedback/Toaster';
import { BrandMark, Wordmark } from '@/components/ui/BrandMark';
import { Button } from '@/components/ui/Button';
import { SignInSheet } from '@/features/session/SignInSheet';
import { useSession } from '@/features/session/store';
import { useRehydrateStores } from '@/features/session/useRehydrateStores';
import { BrowserApiError, browserApiRequest } from '@/lib/api/client';

const TelegramAuthResponseSchema = z.object({
  telegramUserId: z.string().regex(/^\d+$/),
  username: z.string().nullable(),
  defaultWallet: z.string().regex(/^0x[a-fA-F0-9]{40}$/).nullable(),
  xLinked: z.boolean(),
  linkedAt: z.string().datetime(),
});

type TelegramWebApp = {
  initData: string;
  ready: () => void;
  expand: () => void;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function TelegramStartScreen() {
  useRehydrateStores();
  const { user, status, refreshSession, openSignIn } = useSession();
  const [initData, setInitData] = useState<string | null>(null);
  const [telegramAvailable, setTelegramAvailable] = useState<boolean | null>(null);
  const [linking, setLinking] = useState(false);
  const [linked, setLinked] = useState(false);

  useEffect(() => {
    const webApp = window.Telegram?.WebApp;
    if (!webApp?.initData) {
      setTelegramAvailable(false);
      return;
    }
    webApp.ready();
    webApp.expand();
    setInitData(webApp.initData);
    setTelegramAvailable(true);
  }, []);

  async function continueWithTelegram() {
    if (!initData) return;
    setLinking(true);
    try {
      await browserApiRequest('/v1/telegram/auth', TelegramAuthResponseSchema, {
        method: 'POST',
        body: { initData },
      });
      await refreshSession();
      setLinked(true);
      useToast.getState().show('Telegram is linked to your Femeora account.', {
        title: 'Telegram connected',
      });
    } catch (error) {
      const message = error instanceof BrowserApiError ? error.code : 'TELEGRAM_AUTH_FAILED';
      useToast.getState().show(message, { title: 'Telegram connection failed', tone: 'error' });
    } finally {
      setLinking(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-gutter py-8">
      <header className="flex items-center gap-3 border-b border-line pb-5">
        <BrandMark />
        <Wordmark />
        <span className="t-label ml-auto text-muted">Telegram</span>
      </header>

      <section className="flex flex-1 flex-col justify-center gap-6 py-10">
        <div className="space-y-2">
          <p className="t-label text-up">Non-custodial access</p>
          <h1 className="text-3xl font-medium tracking-tight">LP callouts from Telegram</h1>
          <p className="max-w-md text-muted">
            Link Telegram to Femeora, choose one of your verified wallets, and approve every
            on-chain action in your own wallet. The bot never receives private keys.
          </p>
        </div>

        {telegramAvailable === false ? (
          <div className="glass rounded-[2px] border border-line p-5">
            <p className="font-medium">Open this screen from the official Femeora Telegram bot.</p>
            <p className="mt-2 text-sm text-muted">
              Telegram authentication data is intentionally unavailable in a normal browser.
            </p>
          </div>
        ) : null}

        {telegramAvailable && !linked ? (
          <Button
            type="button"
            variant="primary"
            block
            disabled={linking || status === 'loading'}
            onClick={() => void continueWithTelegram()}
          >
            {linking ? 'Verifying Telegram' : 'Continue with Telegram'}
          </Button>
        ) : null}

        {(linked || (telegramAvailable && user)) && user ? (
          <div className="glass flex flex-col gap-4 rounded-[2px] border border-line p-5">
            <div>
              <p className="t-label text-muted">Connected identity</p>
              <p className="mt-1 font-medium">@{user.handle}</p>
            </div>
            <div>
              <p className="t-label text-muted">Verified wallets</p>
              <p className="mt-1 break-all text-sm">
                {user.wallets.length > 0 ? user.wallets.join(', ') : 'No wallet linked yet'}
              </p>
            </div>
            {user.wallets.length === 0 ? (
              <Button type="button" block onClick={openSignIn}>
                Connect and verify wallet
              </Button>
            ) : (
              <p className="text-sm text-up">Ready for pool screening, LP and Tail flows.</p>
            )}
          </div>
        ) : null}
      </section>

      <p className="t-label border-t border-line pt-5 text-muted">
        Femeora never asks for a seed phrase or private key.
      </p>
      <SignInSheet />
      <Toaster />
    </main>
  );
}
