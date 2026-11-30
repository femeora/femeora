import { CHAINS, DEFAULT_CHAIN_SLUG, chainById, chainBySlug, type ChainSlug } from '@fomeora/types';

/** Cookie holding the chain slug the visitor is browsing. Not sensitive, so readable by the client. */
export const CHAIN_COOKIE = 'femeora_chain';

export function parseChainSlug(value: string | null | undefined): ChainSlug {
  return value && chainBySlug(value) ? (value as ChainSlug) : DEFAULT_CHAIN_SLUG;
}

/** Accepts a slug (`plasma`) or a numeric chain id (`9745`), as used in `/p/[chain]/[pool]`. */
export function chainSlugFromParam(param: string): ChainSlug | null {
  if (chainBySlug(param)) return param as ChainSlug;
  const byId = /^\d+$/.test(param) ? chainById(Number(param)) : null;
  return byId ? byId.slug : null;
}

/** Routes that are not scoped to a chain; the API serves them once, at the root. */
const GLOBAL_API_PATHS = [/^\/v1\/me(?:\/|$)/, /^\/v1\/auth\//, /^\/v1\/telegram\//];

export function isGlobalApiPath(path: string): boolean {
  return GLOBAL_API_PATHS.some(pattern => pattern.test(path));
}

/** `/v1/pools` stays unchanged for the default chain and becomes `/plasma/v1/pools` for others. */
export function chainApiPath(path: string, slug: ChainSlug): string {
  if (slug === DEFAULT_CHAIN_SLUG || isGlobalApiPath(path)) return path;
  return `/${slug}${path}`;
}

export function readBrowserChain(): ChainSlug {
  if (typeof document === 'undefined') return DEFAULT_CHAIN_SLUG;
  const match = document.cookie.split('; ').find(entry => entry.startsWith(`${CHAIN_COOKIE}=`));
  return parseChainSlug(match?.slice(CHAIN_COOKIE.length + 1));
}

export function writeBrowserChain(slug: ChainSlug): void {
  document.cookie = `${CHAIN_COOKIE}=${slug}; path=/; max-age=31536000; samesite=lax`;
}

export { CHAINS };
