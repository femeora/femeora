'use client';

import { chainById } from '@fomeora/types';
import { create } from 'zustand';

import { readBrowserChain, writeBrowserChain } from '@/lib/chain';

import type { Callout } from './model/callout';

interface CalloutsState {
  /** Callout whose Tail sheet is open. */
  tailing: Callout | null;
  openTail: (callout: Callout) => void;
  closeTail: () => void;
}

/** Social actions on callouts (brief 7.4) and the Tail sheet (brief 6.1). */
export const useCallouts = create<CalloutsState>(set => ({
  tailing: null,
  openTail: callout => {
    // Tailing signs a transaction, and the wallet and quotes are bound to the visitor's chain. For a
    // callout from another chain, switch to it and continue on the callout's own page.
    const chain = chainById(callout.pool.chainId);
    if (chain && chain.slug !== readBrowserChain() && typeof window !== 'undefined') {
      writeBrowserChain(chain.slug);
      window.location.assign(`/c/${callout.id}`);
      return;
    }
    set({ tailing: callout });
  },
  closeTail: () => set({ tailing: null }),
}));
