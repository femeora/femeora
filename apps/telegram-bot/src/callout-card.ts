import { DEFAULT_CHAIN_SLUG, type ChainSlug } from '@fomeora/types';
import { InlineKeyboard } from 'grammy';

import { escapeHtml } from './pools.js';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export interface CardCallout {
  id: string;
  caption: string | null;
  user: { handle: string; xVerified: boolean };
  pool: { address: string; type: 'DLMM' | 'DAMM' };
  stats: { tails: number };
  antiShill: { isFreshWallet: boolean | null; quickExit: boolean; quickExitMinutes: number | null; selfTailDetected: boolean };
}

export function parseCalloutId(input: string): string | null {
  return UUID.exec(input)?.[0]?.toLowerCase() ?? null;
}

export function createCalloutClient(input: { apiBaseUrl: string; chain?: ChainSlug; fetchImpl?: typeof fetch }) {
  const doFetch = input.fetchImpl ?? fetch;
  // Non-default chains are served under `/<slug>/v1/*`.
  const prefix = input.chain && input.chain !== DEFAULT_CHAIN_SLUG ? `/${input.chain}` : '';
  const get = async (path: string): Promise<unknown> => {
    const response = await doFetch(new URL(`${prefix}${path}`, input.apiBaseUrl), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(6_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`CALLOUT_HTTP_${response.status}`);
    return response.json();
  };
  const isCallout = (value: unknown): value is CardCallout =>
    typeof value === 'object' && value !== null && 'id' in value && 'user' in value && 'pool' in value && 'stats' in value;
  return {
    async get(id: string): Promise<CardCallout | null> {
      const body = await get(`/v1/callouts/${id}`);
      return isCallout(body) ? body : null;
    },
    async list(tab: 'callouts' | 'best', limit: number): Promise<CardCallout[]> {
      const body = (await get(`/v1/feed?tab=${tab}&limit=${limit}`)) as { data?: unknown[] } | null;
      return (body?.data ?? []).filter(isCallout);
    },
  };
}

function badges(callout: CardCallout) {
  const items: string[] = [];
  if (callout.user.xVerified) items.push('✔ verified X');
  if (callout.antiShill.isFreshWallet) items.push('⚠ fresh wallet');
  if (callout.antiShill.quickExit) items.push(`⚠ exited${callout.antiShill.quickExitMinutes === null ? '' : ` ${callout.antiShill.quickExitMinutes}m`} after call`);
  if (callout.antiShill.selfTailDetected) items.push('⚠ self-tail detected');
  return items;
}

/**
 * A callout card: the rendered OG image as a photo, the caller's own words, honest anti-shill badges,
 * and buttons that only open femeora.tech or the Mini App. Mini App buttons work in private chats only.
 */
export function buildCalloutCard(callout: CardCallout, webBaseUrl: string, chain: ChainSlug = DEFAULT_CHAIN_SLUG) {
  const publicUrl = new URL(`/c/${callout.id}`, webBaseUrl).toString();
  const photo = new URL(`/c/${callout.id}/opengraph-image`, webBaseUrl).toString();
  const lines = [`<b>@${escapeHtml(callout.user.handle)}</b>`];
  if (callout.caption) lines.push(escapeHtml(callout.caption.slice(0, 280)));
  const flags = badges(callout);
  if (flags.length > 0) lines.push(flags.join(' · '));
  lines.push(`Tails: ${callout.stats.tails}`);
  lines.push(`<a href="${publicUrl}">${publicUrl.replace(/^https?:\/\//, '')}</a>`);
  const share = new URL('https://x.com/intent/post');
  share.searchParams.set('url', publicUrl);
  const keyboard = new InlineKeyboard()
    .webApp('Tail', new URL(`/tg/callouts?pool=${callout.pool.address}&tail=${callout.id}${chain === DEFAULT_CHAIN_SLUG ? '' : `&chain=${chain}`}`, webBaseUrl).toString())
    .url('View', publicUrl)
    .url('Share to X', share.toString());
  return { photo, caption: lines.join('\n').slice(0, 1_024), keyboard };
}
