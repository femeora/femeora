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

// Callout ids are global UUIDs. A cross-chain feed remembers which chain each callout came from so
// follow-up calls (like, repost, comments) reach the chain that actually holds it.
const calloutChains = new Map<string, ChainSlug>();
const CALLOUT_PATH = /^\/v1\/callouts\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

export function rememberCalloutChain(id: string, slug: ChainSlug): void {
  calloutChains.set(id.toLowerCase(), slug);
}

/** The chain a callout path belongs to when it came from a cross-chain feed, otherwise null. */
export function chainForApiPath(path: string): ChainSlug | null {
  const id = CALLOUT_PATH.exec(path)?.[1];
  return id ? (calloutChains.get(id.toLowerCase()) ?? null) : null;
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
