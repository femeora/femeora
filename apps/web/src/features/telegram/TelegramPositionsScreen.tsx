'use client';

import type { ApiIndexedPosition } from '@fomeora/types';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Toaster } from '@/components/feedback/Toaster';
import { BrandMark, Wordmark } from '@/components/ui/BrandMark';
import { Button } from '@/components/ui/Button';
import { TokenPair } from '@/components/ui/TokenPair';
import { PostPositionCalloutButton } from '@/features/callouts/components/PostPositionCalloutButton';
import { PositionActionPanel } from '@/features/portfolio/components/PositionActionPanel';
import { usePositions } from '@/features/portfolio/usePositions';
import { SignInSheet } from '@/features/session/SignInSheet';
import { useRehydrateStores } from '@/features/session/useRehydrateStores';
import { useWallet } from '@/features/wallet/store';
import { openApiEventStream } from '@/lib/api/realtime';

const shapeLabel = ['Spot', 'Curve', 'Bid-Ask', 'Custom'] as const;

interface TelegramWebApp {
  ready: () => void;
  expand: () => void;
}

function positionStatus(position: ApiIndexedPosition): string {
  if (position.status !== 'open') return position.status;
  const active = position.pool.activeBin;
  if (active === null) return position.pool.type === 'DAMM' ? 'in range' : 'unknown';
  return active >= position.lowerBin && active <= position.upperBin ? 'in range' : 'out of range';
}

/** Mobile position manager for the Telegram Mini App. Every action reuses the portfolio flow and is signed in the user's own wallet. */
export function TelegramPositionsScreen() {
  useRehydrateStores();
  const { account, connect, status } = useWallet();
  const { data, error, isLoading, mutate } = usePositions();
  const [managingId, setManagingId] = useState<string | null>(null);
  const [postId, setPostId] = useState<string | null>(null);

  useEffect(() => {
    const webApp = (window as unknown as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
    webApp?.ready();
    webApp?.expand();
    setPostId(new URLSearchParams(window.location.search).get('post'));
  }, []);

  useEffect(() => {
    if (!account) return undefined;
    return openApiEventStream(`/v1/positions/${account}/stream`, { onMessage: () => void mutate() });
  }, [account, mutate]);

  const positions = data?.data ?? [];
  const open = positions.filter(position => position.status === 'open');

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-gutter py-6">
      <header className="flex items-center gap-3 border-b border-line pb-4">
        <BrandMark />
        <Wordmark />
        <span className="t-label ml-auto text-muted">Positions</span>
      </header>

      {!account ? (
        <section className="flex flex-1 flex-col justify-center gap-4 py-10">
          <h1 className="text-2xl font-medium tracking-tight">Your positions live here.</h1>
          <p className="text-muted">
            Connect the wallet that owns your positions. Every action is approved in your own wallet.
          </p>
          <Button variant="primary" block disabled={status === 'connecting' || status === 'idle'} onClick={() => void connect()}>
            {status === 'connecting' ? 'Connecting…' : 'Connect wallet'}
          </Button>
        </section>
      ) : (
        <section className="flex flex-col gap-3 py-5">
          <p className="t-label break-all text-muted">Wallet {account} · {open.length} open</p>
          {isLoading ? <div className="glass rounded-[2px] p-5 text-muted">Loading canonical positions…</div> : null}
          {error ? (
            <div role="alert" className="glass rounded-[2px] p-5">
              <p className="text-down">Positions unavailable. No local fallback is shown.</p>
              <button type="button" onClick={() => void mutate()} className="t-label mt-3 min-h-11 text-signal underline underline-offset-4">
                Retry
              </button>
            </div>
          ) : null}
          {!isLoading && !error && positions.length === 0 ? (
            <div className="glass flex flex-col items-start gap-3 rounded-[2px] p-5">
              <p className="text-muted">No indexed positions for this wallet.</p>
              <Link href="/tg/lp" className="t-label min-h-11 text-signal underline underline-offset-4">
                Open a position
              </Link>
            </div>
          ) : null}
          {positions.map(position => (
            <article key={`${position.chainId}:${position.id}`} className="glass rounded-[2px] border border-line p-4">
              <div className="flex items-start justify-between gap-3">
                <Link href={`/tg/lp?pool=${position.pool.address}`} className="inline-flex">
                  <TokenPair
                    tokenX={position.pool.baseIsTokenX === false ? position.pool.tokenY : position.pool.tokenX}
                    tokenY={position.pool.baseIsTokenX === false ? position.pool.tokenX : position.pool.tokenY}
                    compact
                  />
                </Link>
                <span
                  className={`t-label capitalize ${positionStatus(position) === 'out of range' ? 'text-down' : 'text-up'}`}
                >
                  {positionStatus(position)}
                </span>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-[0.8125rem] tabular-nums">
                <div><dt className="t-label text-muted">Shape</dt><dd>{shapeLabel[position.shape] ?? 'Custom'}</dd></div>
                <div><dt className="t-label text-muted">Range</dt><dd>Bin {position.lowerBin} to {position.upperBin}</dd></div>
                <div><dt className="t-label text-muted">Value · quote</dt><dd>{position.valueQuote ?? 'Unavailable'}</dd></div>
                <div><dt className="t-label text-muted">Earned</dt><dd>{position.earnedQuote}</dd></div>
              </dl>
              {!position.poolCanonical ? (
                <p className="t-label mt-3 text-down">Needs migration to the canonical pool.</p>
              ) : null}
              {position.status === 'open' ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  {!position.calloutId ? <PostPositionCalloutButton position={position} onPosted={mutate} autoOpen={postId === position.id} /> : null}
                  <Button
                    className="min-h-9"
                    onClick={() => setManagingId(current => (current === position.id ? null : position.id))}
                  >
                    {managingId === position.id ? 'Hide' : 'Manage'}
                  </Button>
                </div>
              ) : null}
              {managingId === position.id ? (
                <div className="mt-4">
                  <PositionActionPanel position={position} onConfirmed={mutate} />
                </div>
              ) : null}
            </article>
          ))}
        </section>
      )}
      <SignInSheet />
      <Toaster />
    </main>
  );
}
