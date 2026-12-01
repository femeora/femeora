'use client';

import type { ChainSlug } from '@fomeora/types';
import { useCallback, useEffect, useState } from 'react';

import { openApiEventStream } from '@/lib/api/realtime';

/** One stream per chain; with no chains given it follows the visitor's chain cookie. */
export function useFeedRealtime(refresh: () => Promise<unknown>, chains: readonly ChainSlug[] = []) {
  const [pendingIds, setPendingIds] = useState<string[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const chainKey = chains.join(',');
  useEffect(() => {
    const onMessage = (message: Parameters<Parameters<typeof openApiEventStream>[1]['onMessage']>[0]) => {
      if (message.topic === 'callout.new' && message.aggregateId) {
        setPendingIds(current => current.includes(message.aggregateId!) ? current : [message.aggregateId!, ...current]);
        return;
      }
      if (
        message.topic === 'callout.update' ||
        message.topic === 'callout.stats' ||
        message.topic === 'callout.reward'
      ) void refresh();
      if (message.topic === 'launch.new' || message.topic === 'launch.progress' || message.topic === 'launch.revenue' || message.topic === 'launch.graduated') {
        void refresh();
      }
    };
    const onError = (error: Error) => setStreamError(error.message);
    const targets: (ChainSlug | undefined)[] = chainKey ? (chainKey.split(',') as ChainSlug[]) : [undefined];
    const closers = targets.map(chain =>
      openApiEventStream('/v1/feed/stream', { onMessage, onError, ...(chain ? { chain } : {}) })
    );
    return () => closers.forEach(close => close());
  }, [refresh, chainKey]);
  const release = useCallback(async () => {
    await refresh();
    setPendingIds([]);
    setStreamError(null);
  }, [refresh]);
  return { pendingCount: pendingIds.length, streamError, release };
}
