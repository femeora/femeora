import { loadWebEnvironment } from '@fomeora/env';
import { chainBySlug, DEFAULT_CHAIN_SLUG, type ChainDefinition } from '@fomeora/types';
import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC_WALLET_RPCS = {
  mainnet: 'https://robinhood.drpc.org',
  testnet: 'https://rpc.testnet.chain.robinhood.com',
} as const;

export const dynamic = 'force-dynamic';

export function GET(request: NextRequest) {
  const environment = loadWebEnvironment();
  const slug = request.nextUrl.searchParams.get('chain') ?? DEFAULT_CHAIN_SLUG;
  const chain: ChainDefinition | null = chainBySlug(slug);
  // Only mainnet serves Plasma; the default chain keeps its network-specific public RPC.
  const rpcUrl =
    chain && chain.slug !== DEFAULT_CHAIN_SLUG && environment.APP_NETWORK === 'mainnet'
      ? chain.publicRpcUrl
      : PUBLIC_WALLET_RPCS[environment.APP_NETWORK];
  const chains =
    environment.PLASMA_ENABLED === 'true' && environment.APP_NETWORK === 'mainnet'
      ? [DEFAULT_CHAIN_SLUG, 'plasma']
      : [DEFAULT_CHAIN_SLUG];
  return NextResponse.json(
    {
      chains,
      projectId: environment.WALLETCONNECT_PROJECTID ?? null,
      rpcUrl,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
