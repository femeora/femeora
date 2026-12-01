export const INDEXER_FRESH_MS = 5 * 60 * 1_000;

export interface IndexerHealthRow {
  status: string;
  updatedAt: Date;
  latestBlock: bigint;
  safeBlock: bigint;
  lastIndexedBlock: bigint | null;
  lagBlocks: bigint;
  lastSuccessAt: Date | null;
}

export interface ChainHealth {
  status: 'ok' | 'degraded';
  indexer: {
    status: string;
    latestBlock: string;
    safeBlock: string;
    lastIndexedBlock: string | null;
    lagBlocks: string;
    lastSuccessAt: string | null;
    fresh: boolean;
  } | null;
}

/** Public health of one chain's indexer. A missing row or a stale heartbeat reads as degraded. */
export function describeChainHealth(row: IndexerHealthRow | null, now = Date.now()): ChainHealth {
  if (!row) return { status: 'degraded', indexer: null };
  const fresh = now - row.updatedAt.getTime() < INDEXER_FRESH_MS;
  return {
    status: row.status === 'healthy' && fresh ? 'ok' : 'degraded',
    indexer: {
      status: row.status,
      latestBlock: row.latestBlock.toString(),
      safeBlock: row.safeBlock.toString(),
      lastIndexedBlock: row.lastIndexedBlock?.toString() ?? null,
      lagBlocks: row.lagBlocks.toString(),
      lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
      fresh,
    },
  };
}
