/**
 * Public chain registry shared by the API, web app, indexer and tooling.
 *
 * Only public facts live here. Private RPC endpoints stay in environment variables.
 * Re-check Plasma values against docs.plasma.org before every deployment; the chain is in beta.
 */
export type ChainSlug = 'robinhood' | 'plasma';

export interface ChainDefinition {
  readonly chainId: number;
  readonly slug: ChainSlug;
  readonly name: string;
  readonly nativeCurrency: { readonly name: string; readonly symbol: string; readonly decimals: 18 };
  readonly explorerUrl: string;
  /** Public RPC used only for wallet receipts. Rate limited; never used for indexing or the API. */
  readonly publicRpcUrl: string;
  /** Symbol of the default quote asset for new pools on this chain. */
  readonly quoteSymbol: string;
}

export const ROBINHOOD_CHAIN_ID = 4_663;
export const PLASMA_CHAIN_ID = 9_745;

export const CHAINS: Readonly<Record<ChainSlug, ChainDefinition>> = {
  robinhood: {
    chainId: ROBINHOOD_CHAIN_ID,
    slug: 'robinhood',
    name: 'Robinhood Chain',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    explorerUrl: 'https://explorer.chain.robinhood.com',
    publicRpcUrl: 'https://robinhood.drpc.org',
    quoteSymbol: 'USDG',
  },
  plasma: {
    chainId: PLASMA_CHAIN_ID,
    slug: 'plasma',
    name: 'Plasma',
    nativeCurrency: { name: 'XPL', symbol: 'XPL', decimals: 18 },
    explorerUrl: 'https://plasmascan.to',
    publicRpcUrl: 'https://rpc.plasma.to',
    quoteSymbol: 'USDT0',
  },
};

/** The chain Femeora has always served; unprefixed API routes keep targeting it. */
export const DEFAULT_CHAIN_SLUG: ChainSlug = 'robinhood';

export const CHAIN_LIST: readonly ChainDefinition[] = Object.values(CHAINS);

export function chainBySlug(slug: string): ChainDefinition | null {
  return Object.prototype.hasOwnProperty.call(CHAINS, slug) ? CHAINS[slug as ChainSlug] : null;
}

export function chainById(chainId: number): ChainDefinition | null {
  return CHAIN_LIST.find(chain => chain.chainId === chainId) ?? null;
}

/** Mainnet environments may serve either chain; testnet stays Robinhood-only. */
export const ALLOWED_CHAIN_IDS = {
  testnet: [46_630],
  mainnet: [ROBINHOOD_CHAIN_ID, PLASMA_CHAIN_ID],
} as const;
