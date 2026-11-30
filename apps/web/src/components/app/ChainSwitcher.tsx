'use client';

import { CHAINS, type ChainSlug } from '@fomeora/types';
import { useEffect, useState } from 'react';

import { useWallet } from '@/features/wallet/store';
import { readBrowserChain, writeBrowserChain } from '@/lib/chain';

/** Pool and callout URLs belong to one chain, so leaving that chain must leave the page too. */
const CHAIN_BOUND_PATH = /^\/(?:p|c|lp)\//;

/**
 * Chain selector for the app header. Hidden until the server reports more than one chain, so a
 * Robinhood-only deployment looks exactly as before.
 */
export function ChainSwitcher() {
  const enabledChains = useWallet(state => state.enabledChains);
  const [selected, setSelected] = useState<ChainSlug>('robinhood');

  useEffect(() => setSelected(readBrowserChain()), []);

  if (enabledChains.length < 2) return null;

  function choose(slug: ChainSlug) {
    if (slug === selected) return;
    writeBrowserChain(slug);
    // A full reload is deliberate: wallet config, SSE streams and cached reads are all chain-bound.
    if (CHAIN_BOUND_PATH.test(window.location.pathname)) window.location.assign('/pools');
    else window.location.reload();
  }

  return (
    <label className="t-label inline-flex shrink-0 items-center gap-2 text-muted">
      <span className="sr-only">Network</span>
      <select
        value={selected}
        onChange={event => choose(event.target.value as ChainSlug)}
        className="min-h-9 rounded-[2px] border border-line bg-bg px-2 text-fg"
        aria-label="Select network"
      >
        {enabledChains.map(slug => (
          <option key={slug} value={slug}>
            {CHAINS[slug as ChainSlug]?.name ?? slug}
          </option>
        ))}
      </select>
    </label>
  );
}
