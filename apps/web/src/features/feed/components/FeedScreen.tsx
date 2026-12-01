'use client';

import {
  ApiFeedSchema,
  ApiFemBurnSchema,
  ApiLaunchpadSchema,
  ApiLaunchpadShareActivitySchema,
  ApiLaunchSchema,
  ApiPoolAssetListSchema,
  ApiPredictionMarketListSchema,
  ApiPredictionCalloutListSchema,
  apiListSchema,
  CHAINS,
  type ChainSlug,
} from '@fomeora/types';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useId, useMemo, useRef, useState } from 'react';

import { ArrowRight } from '@/components/ui/icons';
import { Tabs } from '@/components/ui/Tabs';
import { BuybackFeedPost } from '@/features/burn/components/BuybackFeedPost';
import { CalloutPost } from '@/features/callouts/components/CalloutPost';
import { QuoteCalloutPost } from '@/features/callouts/components/QuoteCalloutPost';
import { apiFeedCalloutToCallout } from '@/features/callouts/model/fromApi';
import { LaunchCard } from '@/features/launch/components/LaunchCard';
import {
  LaunchpadCreatedPost,
  LaunchpadQuotePost,
} from '@/features/launch/components/LaunchpadCreatedPost';
import { LaunchpadShareActivityPost } from '@/features/launch/components/LaunchpadShareActivityPost';
import { PredictionCalloutPost } from '@/features/prediction/PredictionCalloutPost';
import { PredictionMarketCreatedPost } from '@/features/prediction/PredictionMarketCreatedPost';
import { useSession } from '@/features/session/store';
import { useWallet } from '@/features/wallet/store';
import { useApiResource } from '@/lib/api/useApiResource';
import { rememberCalloutChain } from '@/lib/chain';

import { useFeedRealtime } from '../hooks/useFeedRealtime';
import {
  filterBySide,
  mergeChainCallouts,
  SIDE_FILTERS,
  type FeedChainFilter,
  type FeedTab,
  type SideFilter,
} from '../model/feed';

import { FeedRail } from './FeedRail';
import { NewCalloutsPill } from './NewCalloutsPill';

const tabItems: readonly { value: FeedTab; label: string }[] = [
  { value: 'callouts', label: 'Callouts' },
  { value: 'following', label: 'Following' },
  { value: 'best', label: 'Best' },
];

function EmptyFeed({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  return (
    <div className="px-gutter py-8 sm:py-12">
      <div className="glass relative overflow-hidden rounded-[2px] border border-line p-6 sm:p-8">
        <div
          aria-hidden="true"
          className="absolute -right-12 -top-16 size-48 rounded-full border border-fg/[0.06] shadow-[0_0_60px_rgb(var(--fg)/0.04)]"
        />
        <p className="t-label text-signal">The feed starts onchain</p>
        <h2 className="mt-3 max-w-md text-2xl font-medium tracking-tight">
          {filtered ? 'No callouts match this side yet.' : 'Be the first caller in this pool.'}
        </h2>
        <p className="mt-3 max-w-lg text-muted">
          Create a liquidity position, publish it as a callout, and it will appear here after the
          transaction reaches the safe block.
        </p>

        <ol className="mt-7 grid gap-px overflow-hidden rounded-[2px] bg-line sm:grid-cols-3">
          {['Choose a canonical pool', 'Create an LP range', 'Post it as a callout'].map(
            (step, index) => (
              <li key={step} className="bg-panel/95 p-4">
                <span className="t-label text-faint">0{index + 1}</span>
                <span className="mt-2 block text-sm">{step}</span>
              </li>
            )
          )}
        </ol>

        <div className="mt-6 flex flex-wrap items-center gap-4">
          <Link
            href="/pools"
            className="glass-control t-label inline-flex min-h-11 items-center rounded-[2px] px-4 hover:border-line-strong"
          >
            Browse pools <ArrowRight aria-hidden="true" className="ml-2 size-4" />
          </Link>
          {filtered ? (
            <button
              type="button"
              onClick={onClear}
              className="min-h-11 text-sm text-muted underline underline-offset-4 hover:text-fg"
            >
              Clear side filter
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** API-backed feed. SSE only buffers notification IDs; REST remains the source of truth. */
export function FeedScreen() {
  const searchParams = useSearchParams();
  const launchpadFilter = searchParams.get('launchpad');
  const [tab, setTab] = useState<FeedTab>('callouts');
  const [side, setSide] = useState<SideFilter>('all');
  const sideId = useId();
  const user = useSession(state => state.user);
  const openSignIn = useSession(state => state.openSignIn);
  const enabledChains = useWallet(state => state.enabledChains) as ChainSlug[];
  const multiChain = enabledChains.length > 1;
  const [chainFilter, setChainFilter] = useState<FeedChainFilter>('all');
  const chainFilterId = useId();
  const feedChains: ChainSlug[] = !multiChain
    ? []
    : chainFilter === 'all'
      ? enabledChains
      : enabledChains.includes(chainFilter)
        ? [chainFilter]
        : enabledChains;
  // Launchpads, shares, burns and prediction markets exist on the home chain only. With several
  // chains they are pinned to it and shown unless the feed is narrowed to another chain.
  const homeChain: ChainSlug | undefined = multiChain ? 'robinhood' : undefined;
  const showHomeOnly = !multiChain || feedChains.includes('robinhood');
  const path =
    tab === 'following' && !user
      ? null
      : `/v1/feed?tab=${tab}&limit=50&window=24h${launchpadFilter ? `&launchpad=${encodeURIComponent(launchpadFilter)}` : ''}`;
  const single = useApiResource(multiChain ? null : path, ApiFeedSchema);
  const homeFeed = useApiResource(
    feedChains.includes('robinhood') ? path : null,
    ApiFeedSchema,
    undefined,
    'robinhood'
  );
  const plasmaFeed = useApiResource(
    feedChains.includes('plasma') ? path : null,
    ApiFeedSchema,
    undefined,
    'plasma'
  );
  const chainsKey = feedChains.join(',');
  const homeData = homeFeed.data;
  const plasmaData = plasmaFeed.data;
  const data = useMemo(() => {
    if (!multiChain) return single.data;
    const loaded = [
      { slug: 'robinhood' as const, feed: homeData },
      { slug: 'plasma' as const, feed: plasmaData },
    ].filter(part => chainsKey.split(',').includes(part.slug) && part.feed);
    if (loaded.length === 0) return undefined;
    for (const part of loaded) {
      for (const callout of part.feed!.data) rememberCalloutChain(callout.id, part.slug);
    }
    return {
      data: mergeChainCallouts(loaded.map(part => part.feed!.data)),
      nextCursor: null,
    };
  }, [multiChain, single.data, homeData, plasmaData, chainsKey]);
  const shown = [
    ...(feedChains.includes('robinhood') ? [homeFeed] : []),
    ...(feedChains.includes('plasma') ? [plasmaFeed] : []),
  ];
  const error = multiChain
    ? shown.length > 0 && shown.every(resource => resource.error)
      ? shown[0]!.error
      : undefined
    : single.error;
  const isLoading = multiChain ? shown.some(resource => resource.isLoading) && !data : single.isLoading;
  // `mutate` must stay referentially stable: it feeds `refresh`, which keys the realtime streams.
  const feedMutators = [single.mutate, homeFeed.mutate, plasmaFeed.mutate];
  const mutatorsRef = useRef({ multiChain, chainsKey, feedMutators });
  mutatorsRef.current = { multiChain, chainsKey, feedMutators };
  const mutate = useCallback(async () => {
    const { multiChain: multi, chainsKey: keys, feedMutators: [one, home, plasma] } = mutatorsRef.current;
    if (!multi) await one!();
    else {
      const chains = keys.split(',');
      await Promise.all([
        ...(chains.includes('robinhood') ? [home!()] : []),
        ...(chains.includes('plasma') ? [plasma!()] : []),
      ]);
    }
  }, []);
  const launches = useApiResource(
    tab === 'callouts' && showHomeOnly
      ? `/v1/launches${launchpadFilter ? `?launchpad=${encodeURIComponent(launchpadFilter)}` : ''}`
      : null,
    apiListSchema(ApiLaunchSchema),
    undefined,
    homeChain
  );
  const mutateLaunches = launches.mutate;
  const launchpads = useApiResource(
    showHomeOnly ? '/v1/launchpads' : null,
    apiListSchema(ApiLaunchpadSchema),
    undefined,
    homeChain
  );
  const mutateLaunchpads = launchpads.mutate;
  const shareActivity = useApiResource(
    tab === 'callouts' && side === 'all' && showHomeOnly
      ? `/v1/launchpad-shares/activity?limit=20${launchpadFilter ? `&launchpad=${encodeURIComponent(launchpadFilter)}` : ''}`
      : null,
    ApiLaunchpadShareActivitySchema,
    undefined,
    homeChain
  );
  const mutateShareActivity = shareActivity.mutate;
  const burnActivity = useApiResource(
    tab === 'callouts' && side === 'all' && !launchpadFilter && showHomeOnly ? '/v1/fem/burn' : null,
    ApiFemBurnSchema,
    undefined,
    homeChain
  );
  const mutateBurnActivity = burnActivity.mutate;
  const predictionMarkets = useApiResource(
    tab === 'callouts' && side === 'all' && !launchpadFilter && showHomeOnly ? '/v1/markets' : null,
    ApiPredictionMarketListSchema,
    undefined,
    homeChain
  );
  const mutatePredictionMarkets = predictionMarkets.mutate;
  const predictionCallouts = useApiResource(
    tab === 'callouts' && side === 'all' && !launchpadFilter && showHomeOnly ? '/v1/prediction-callouts' : null,
    ApiPredictionCalloutListSchema,
    undefined,
    homeChain
  );
  const mutatePredictionCallouts = predictionCallouts.mutate;
  const assets = useApiResource('/v1/pool-assets', ApiPoolAssetListSchema, undefined, multiChain ? 'robinhood' : undefined);
  const plasmaAssets = useApiResource(
    multiChain && enabledChains.includes('plasma') ? '/v1/pool-assets' : null,
    ApiPoolAssetListSchema,
    undefined,
    'plasma'
  );
  const assetsByAddress = useMemo(
    () =>
      new Map(
        [...(assets.data?.data ?? []), ...(plasmaAssets.data?.data ?? [])].map(asset => [
          asset.address.toLowerCase(),
          asset,
        ])
      ),
    [assets.data, plasmaAssets.data]
  );
  const refresh = useCallback(async () => {
    await Promise.all([
      mutate(),
      mutateLaunches(),
      mutateLaunchpads(),
      mutateShareActivity(),
      mutateBurnActivity(),
      mutatePredictionMarkets(),
      mutatePredictionCallouts(),
    ]);
  }, [mutate, mutateLaunches, mutateLaunchpads, mutateShareActivity, mutateBurnActivity, mutatePredictionMarkets, mutatePredictionCallouts]);
  const { pendingCount, streamError, release } = useFeedRealtime(refresh, feedChains);
  const visible = useMemo(
    () =>
      filterBySide(
        (data?.data ?? []).map(callout =>
          apiFeedCalloutToCallout(callout, new Date(), assetsByAddress)
        ),
        side
      ),
    [assetsByAddress, data, side]
  );
  const feedItems = useMemo(
    () =>
      [
        ...(side === 'all'
          ? [
              ...(launchpads.data?.data ?? [])
                .filter(launchpad => !launchpadFilter || launchpad.slug === launchpadFilter)
                .flatMap(launchpad => [
                  {
                    kind: 'launchpad' as const,
                    id: launchpad.id,
                    createdAt: launchpad.createdAt,
                    launchpad,
                  },
                  ...launchpad.comments
                    .filter(comment => comment.kind === 'quote')
                    .map(quote => ({
                      kind: 'launchpad-quote' as const,
                      id: quote.id,
                      createdAt: quote.createdAt,
                      launchpad,
                      quote,
                    })),
                ]),
              ...(launches.data?.data ?? []).flatMap(launch => [
                {
                  kind: 'launch' as const,
                  id: launch.id,
                  createdAt: launch.createdAt,
                  launch,
                },
                ...(launch.graduation
                  ? [
                      {
                        kind: 'graduation' as const,
                        id: launch.id,
                        createdAt: launch.graduation.timestamp,
                        launch,
                      },
                    ]
                  : []),
              ]),
              ...(shareActivity.data?.data ?? []).map(activity => ({
                kind: 'launchpad-share' as const,
                id: activity.id,
                createdAt: activity.createdAt,
                activity,
              })),
              ...(burnActivity.data?.executions ?? []).map(execution => ({
                kind: 'fem-buyback' as const,
                id: execution.transactionHash,
                createdAt: execution.timestamp,
                execution,
              })),
              ...(predictionMarkets.data?.data ?? []).map(market => ({
                kind: 'prediction-market' as const,
                id: market.id,
                createdAt: market.createdAt,
                market,
              })),
              ...(predictionCallouts.data?.data ?? []).map(callout => ({ kind: 'prediction-callout' as const, id: callout.id, createdAt: callout.createdAt, callout })),
            ]
          : []),
        ...visible.flatMap(callout => [
          { kind: 'callout' as const, id: callout.id, createdAt: callout.createdAt, callout },
          ...callout.comments
            .filter(comment => comment.kind === 'quote')
            .map(quote => ({
              kind: 'quote' as const,
              id: quote.id,
              createdAt: quote.createdAt,
              callout,
              quote,
            })),
        ]),
      ].sort(
        (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
      ),
    [
      burnActivity.data,
      launches.data,
      launchpadFilter,
      launchpads.data,
      predictionMarkets.data,
      predictionCallouts.data,
      shareActivity.data,
      side,
      visible,
    ]
  );
  const ownIds = new Set(
    (data?.data ?? []).filter(callout => callout.user.id === user?.id).map(callout => callout.id)
  );
  const showNew = async () => {
    await release();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="mx-auto grid max-w-[76rem] xl:grid-cols-[minmax(0,44rem)_minmax(0,1fr)] xl:gap-10">
      <div className="min-w-0 border-line md:border-x">
        <Tabs
          label="Feed"
          items={tabItems}
          value={tab}
          onChange={setTab}
          listClassName="glass-raised sticky top-[var(--app-header-height)] z-10 items-center border-x-0 border-t-0 px-gutter"
          trailing={
            <>
              {multiChain ? (
                <>
                  <label htmlFor={chainFilterId} className="sr-only">
                    Filter by chain
                  </label>
                  <select
                    id={chainFilterId}
                    value={chainFilter}
                    onChange={event => setChainFilter(event.target.value as FeedChainFilter)}
                    className="glass-control t-label ml-auto min-h-9 min-w-0 shrink rounded-[2px] px-2 text-fg [&>option]:bg-panel"
                  >
                    <option value="all">All chains</option>
                    {enabledChains.map(slug => (
                      <option key={slug} value={slug}>
                        {CHAINS[slug].name}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              <label htmlFor={sideId} className="sr-only">
                Filter by side
              </label>
              <select
                id={sideId}
                value={side}
                onChange={event => {
                  const next = SIDE_FILTERS.find(option => option.value === event.target.value);
                  if (next) setSide(next.value);
                }}
                className="glass-control t-label ml-auto min-h-9 w-[8.5rem] min-w-0 shrink rounded-[2px] px-2 text-fg sm:w-auto [&>option]:bg-panel"
              >
                {SIDE_FILTERS.map(option => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </>
          }
        >
          {tab === 'callouts' && (launchpads.data?.data.length ?? 0) > 0 ? (
            <div className="flex gap-2 overflow-x-auto border-b border-line px-gutter py-3">
              {' '}
              <Link
                href="/feed"
                className={`t-label shrink-0 border px-3 py-2 ${!launchpadFilter ? 'border-signal text-signal' : 'border-line text-muted'}`}
              >
                All launchpads
              </Link>
              {launchpads.data!.data.map(pad => (
                <Link
                  key={pad.id}
                  href={`/feed?launchpad=${encodeURIComponent(pad.slug)}`}
                  className={`t-label shrink-0 border px-3 py-2 ${launchpadFilter === pad.slug ? 'border-signal text-signal' : 'border-line text-muted'}`}
                >
                  {pad.name}
                </Link>
              ))}
            </div>
          ) : null}
          {tab === 'callouts' ? (
            <NewCalloutsPill count={pendingCount} onShow={() => void showNew()} />
          ) : null}
          {tab === 'following' && !user ? (
            <div className="px-gutter py-16 text-center">
              <p className="text-lg">Sign in to view followed callers.</p>
              <button
                type="button"
                onClick={openSignIn}
                className="mt-3 min-h-11 text-signal underline underline-offset-4"
              >
                Sign in with X
              </button>
            </div>
          ) : null}
          {path && isLoading ? (
            <p className="px-gutter py-16 text-center text-muted">Loading canonical callouts…</p>
          ) : null}
          {path && error ? (
            <div role="alert" className="px-gutter py-16 text-center">
              <p className="text-down">Feed unavailable.</p>
              <button
                type="button"
                onClick={() => void refresh()}
                className="mt-3 min-h-11 text-signal underline underline-offset-4"
              >
                Retry
              </button>
            </div>
          ) : null}
          {path && !isLoading && !error && feedItems.length === 0 ? (
            <EmptyFeed filtered={side !== 'all'} onClear={() => setSide('all')} />
          ) : null}
          {path && !isLoading && !error
            ? feedItems.map(item =>
                item.kind === 'launchpad' ? (
                  <LaunchpadCreatedPost
                    key={`launchpad:${item.id}`}
                    launchpad={item.launchpad}
                    quoteAsset={assetsByAddress.get(item.launchpad.quoteToken.toLowerCase())}
                    onChanged={() => void refresh()}
                  />
                ) : item.kind === 'launchpad-quote' ? (
                  <LaunchpadQuotePost
                    key={`launchpad-quote:${item.id}`}
                    launchpad={item.launchpad}
                    quote={item.quote}
                    quoteAsset={assetsByAddress.get(item.launchpad.quoteToken.toLowerCase())}
                    onChanged={() => void refresh()}
                  />
                ) : item.kind === 'launch' || item.kind === 'graduation' ? (
                  <div key={`${item.kind}:${item.id}`} className="border-b border-line p-4">
                    <LaunchCard launch={item.launch} variant={item.kind} />
                  </div>
                ) : item.kind === 'launchpad-share' ? (
                  <LaunchpadShareActivityPost
                    key={`launchpad-share:${item.id}`}
                    activity={item.activity}
                  />
                ) : item.kind === 'fem-buyback' ? (
                  <BuybackFeedPost key={`fem-buyback:${item.id}`} execution={item.execution} />
                ) : item.kind === 'prediction-market' ? (
                  <PredictionMarketCreatedPost key={`prediction-market:${item.id}`} market={item.market} />
                ) : item.kind === 'prediction-callout' ? (
                  <PredictionCalloutPost key={`prediction-callout:${item.id}`} callout={item.callout} />
                ) : item.kind === 'callout' ? (
                  <CalloutPost
                    key={`callout:${item.id}`}
                    callout={item.callout}
                    own={ownIds.has(item.callout.id)}
                    onChanged={() => void refresh()}
                  />
                ) : (
                  <QuoteCalloutPost
                    key={`quote:${item.id}`}
                    quote={item.quote}
                    source={item.callout}
                    own={item.quote.caller.id === user?.id}
                    onDeleted={() => void refresh()}
                  />
                )
              )
            : null}
          {streamError ? (
            <p className="t-label px-gutter py-3 text-center text-muted">
              Realtime reconnecting; REST data remains available.
            </p>
          ) : null}
        </Tabs>
      </div>
      <FeedRail />
    </div>
  );
}
