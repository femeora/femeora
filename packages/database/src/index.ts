import { PrismaClient } from '@prisma/client';

declare global {
  // eslint-disable-next-line no-var
  var __prisma: PrismaClient | undefined;
}

/**
 * Optional cap on this process's connection pool. Several services share one database pooler, so a
 * service that should stay small (for example a second chain's indexer) sets DATABASE_POOL_SIZE.
 * Unset, or with its own `connection_limit` already in the URL, Prisma's default applies unchanged.
 */
export function resolveDatasourceUrl(
  url = process.env.DATABASE_URL,
  poolSize = process.env.DATABASE_POOL_SIZE
): string | undefined {
  if (!url || !poolSize || !/^[1-9]\d{0,2}$/.test(poolSize)) return undefined;
  const parsed = new URL(url);
  if (parsed.searchParams.has('connection_limit')) return undefined;
  parsed.searchParams.set('connection_limit', poolSize);
  return parsed.toString();
}

const datasourceUrl = resolveDatasourceUrl();

export const prisma =
  globalThis.__prisma ||
  new PrismaClient({
    ...(datasourceUrl ? { datasourceUrl } : {}),
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalThis.__prisma = prisma;
}

export * from '@prisma/client';
