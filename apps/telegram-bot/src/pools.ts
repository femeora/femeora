import { CHAINS, DEFAULT_CHAIN_SLUG, type ChainSlug } from '@fomeora/types';
import { type Bot, InlineKeyboard } from 'grammy';

export interface ScreenerRow {
  address: string;
  type: 'DLMM' | 'DAMM';
  pair: string;
  tvlQuote: string | null;
  fee24hQuote: string | null;
  feeTvl24h: string | null;
  volume24hQuote: string | null;
  callouts24h: number;
  volatilityBins24h: number;
  binStep: number;
  ageHours: number | null;
  crowding: 'low' | 'medium' | 'high' | 'unavailable';
  pegDeviationBps?: number | null;
  discountedAsset?: string | null;
}

interface ScreenerResponse {
  data: ScreenerRow[];
  nextCursor: string | null;
}

export const PRESETS = {
  hot_fees: 'Hot fees',
  most_called: 'Most called',
  fresh: 'Fresh pools',
  just_graduated: 'Just graduated',
  tightest_peg: 'Tightest peg',
  stable_fee_tvl: 'Stable fee/TVL',
  depeg_buyer: 'Depeg buyer',
} as const;
type PresetKey = keyof typeof PRESETS;

/** Preset buttons per chain. Launchpad graduation exists only on Robinhood; stable views only on Plasma. */
const CHAIN_PRESETS: Record<ChainSlug, readonly PresetKey[]> = {
  robinhood: ['hot_fees', 'most_called', 'fresh', 'just_graduated'],
  plasma: ['hot_fees', 'most_called', 'tightest_peg', 'stable_fee_tvl', 'depeg_buyer'],
};
const CHAIN_CODES: Record<string, ChainSlug> = { r: 'robinhood', p: 'plasma' };
const CHAIN_TO_CODE: Record<ChainSlug, string> = { robinhood: 'r', plasma: 'p' };

const PAGE_SIZE = 5;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const PRESET_CODES: Record<string, PresetKey> = {
  h: 'hot_fees',
  m: 'most_called',
  f: 'fresh',
  g: 'just_graduated',
  t: 'tightest_peg',
  s: 'stable_fee_tvl',
  d: 'depeg_buyer',
};
const PRESET_TO_CODE = Object.fromEntries(Object.entries(PRESET_CODES).map(([code, key]) => [key, code])) as Record<PresetKey, string>;

export function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function formatCompact(value: string | null) {
  if (value === null) return 'n/a';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'n/a';
  if (amount >= 1_000_000_000) return `${(amount / 1_000_000_000).toFixed(2)}B`;
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)}M`;
  if (amount >= 1_000) return `${(amount / 1_000).toFixed(2)}K`;
  return amount.toFixed(amount >= 1 ? 2 : 4);
}

export function formatFeeTvl(value: string | null) {
  if (value === null) return 'n/a';
  const ratio = Number(value);
  return Number.isFinite(ratio) ? `${(ratio * 100).toFixed(2)}%` : 'n/a';
}

function formatAge(hours: number | null) {
  if (hours === null) return 'n/a';
  return hours < 48 ? `${Math.max(1, Math.round(hours))}h` : `${Math.round(hours / 24)}d`;
}

/** Peg line for stable pools, for example `Peg 12 bps off · USDe discounted`; empty elsewhere. */
export function pegChip(row: Pick<ScreenerRow, 'pegDeviationBps' | 'discountedAsset'>) {
  if (row.pegDeviationBps === null || row.pegDeviationBps === undefined) return '';
  if (row.pegDeviationBps === 0) return ' · at peg';
  const asset = row.discountedAsset ? ` · ${escapeHtml(row.discountedAsset)} discounted` : '';
  return ` · peg ${row.pegDeviationBps} bps off${asset}`;
}

function crowdingChip(value: ScreenerRow['crowding']) {
  return value === 'unavailable' ? '' : ` · crowding ${value}`;
}

export function formatPoolRow(row: ScreenerRow, index: number) {
  return [
    `<b>${index}. ${escapeHtml(row.pair)}</b> <i>${row.type}</i>`,
    `TVL ${formatCompact(row.tvlQuote)} · Vol 24h ${formatCompact(row.volume24hQuote)}`,
    `Fee/TVL 24h ${formatFeeTvl(row.feeTvl24h)} · Callouts ${row.callouts24h}${crowdingChip(row.crowding)}${pegChip(row)}`,
  ].join('\n');
}

export function formatPoolCard(row: ScreenerRow) {
  return [
    `<b>${escapeHtml(row.pair)}</b> <i>${row.type}</i>`,
    `<code>${row.address}</code>`,
    '',
    `TVL: ${formatCompact(row.tvlQuote)}`,
    `Volume 24h: ${formatCompact(row.volume24hQuote)}`,
    `Fees 24h: ${formatCompact(row.fee24hQuote)}`,
    `Fee/TVL 24h (historical, not APY): ${formatFeeTvl(row.feeTvl24h)}`,
    `Bin step: ${row.binStep} · Bins crossed 24h: ${row.volatilityBins24h}`,
    `Age: ${formatAge(row.ageHours)} · Callouts 24h: ${row.callouts24h}${crowdingChip(row.crowding)}`,
  ].join('\n');
}

export function createPoolsClient(input: { apiBaseUrl: string; fetchImpl?: typeof fetch }) {
  const doFetch = input.fetchImpl ?? fetch;
  return async function fetchScreener(
    params: Record<string, string>,
    chain: ChainSlug = DEFAULT_CHAIN_SLUG,
  ): Promise<ScreenerResponse> {
    // The default chain keeps its unprefixed route; other chains live under `/<slug>/v1/*`.
    const path = chain === DEFAULT_CHAIN_SLUG ? '/v1/pools/screener' : `/${chain}/v1/pools/screener`;
    const url = new URL(path, input.apiBaseUrl);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const response = await doFetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(6_000) });
    if (!response.ok) throw new Error(`SCREENER_HTTP_${response.status}`);
    const body = (await response.json()) as Partial<ScreenerResponse>;
    if (!Array.isArray(body.data)) throw new Error('SCREENER_BAD_RESPONSE');
    return { data: body.data, nextCursor: body.nextCursor ?? null };
  };
}

function appUrl(baseUrl: string, path: string, params: Record<string, string> = {}) {
  const url = new URL(path, baseUrl);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

function presetRow(active: PresetKey, chain: ChainSlug, chains: readonly ChainSlug[]) {
  const keyboard = new InlineKeyboard();
  if (chains.length > 1) {
    for (const slug of chains) {
      keyboard.text(slug === chain ? `• ${CHAINS[slug].name}` : CHAINS[slug].name, `p:${CHAIN_TO_CODE[slug]}h:0`);
    }
    keyboard.row();
  }
  CHAIN_PRESETS[chain].forEach((key, index) => {
    keyboard.text(key === active ? `• ${PRESETS[key]}` : PRESETS[key], `p:${CHAIN_TO_CODE[chain]}${PRESET_TO_CODE[key]}:0`);
    if (index % 2 === 1) keyboard.row();
  });
  return keyboard.row();
}

export function registerPoolCommands(
  bot: Bot,
  input: {
    webBaseUrl: string;
    apiBaseUrl: string;
    chainId: number;
    /** Chains offered in /pools. Defaults to the default chain only. */
    chains?: readonly ChainSlug[];
    fetchScreener?: ReturnType<typeof createPoolsClient>;
  },
) {
  const fetchScreener = input.fetchScreener ?? createPoolsClient({ apiBaseUrl: input.apiBaseUrl });
  const chains = input.chains ?? [DEFAULT_CHAIN_SLUG];
  const failure = 'Pool data is temporarily unavailable. Please try again in a moment.';

  /** `chain` is added to Mini App links so the web app opens on the right chain. */
  const chainParams = (chain: ChainSlug): Record<string, string> =>
    chain === DEFAULT_CHAIN_SLUG ? {} : { chain };

  async function renderPage(preset: PresetKey, cursor: number, chain: ChainSlug) {
    const page = await fetchScreener({ preset, limit: String(PAGE_SIZE), cursor: String(cursor) }, chain);
    const keyboard = presetRow(preset, chain, chains);
    const chainCode = CHAIN_TO_CODE[chain];
    const title = chains.length > 1 ? `${CHAINS[chain].name} · ${PRESETS[preset]}` : PRESETS[preset];
    if (page.data.length === 0) {
      return { text: `<b>${title}</b>\n\nNo pools match this view yet.`, keyboard };
    }
    page.data.forEach(row => {
      keyboard
        .text(`View ${row.pair}`, `v:${chainCode}:${row.address}`)
        .webApp('LP', appUrl(input.webBaseUrl, '/tg/lp', { pool: row.address, ...chainParams(chain) }))
        .row();
    });
    if (cursor > 0) keyboard.text('‹ Prev', `p:${chainCode}${PRESET_TO_CODE[preset]}:${Math.max(0, cursor - PAGE_SIZE)}`);
    if (page.nextCursor !== null) keyboard.text('Next ›', `p:${chainCode}${PRESET_TO_CODE[preset]}:${page.nextCursor}`);
    const text = [
      `<b>${title}</b> · page ${Math.floor(cursor / PAGE_SIZE) + 1}`,
      '',
      ...page.data.map((row, index) => formatPoolRow(row, cursor + index + 1)),
      '',
      '<i>Fee/TVL is a 24h historical ratio, not APY.</i>',
    ].join('\n\n');
    return { text, keyboard };
  }

  function poolKeyboard(row: ScreenerRow, chain: ChainSlug) {
    const chainId = chain === DEFAULT_CHAIN_SLUG ? input.chainId : CHAINS[chain].chainId;
    return new InlineKeyboard()
      .webApp('LP', appUrl(input.webBaseUrl, '/tg/lp', { pool: row.address, ...chainParams(chain) }))
      .webApp('Callouts', appUrl(input.webBaseUrl, '/tg/callouts', { pool: row.address, ...chainParams(chain) }))
      .url('Chart', appUrl(input.webBaseUrl, `/p/${chainId}/${row.address}`));
  }

  /** A callback may name a chain the deployment does not offer; fall back to the default chain. */
  const allowedChain = (code: string | undefined): ChainSlug => {
    const slug = code ? CHAIN_CODES[code] : undefined;
    return slug && chains.includes(slug) ? slug : DEFAULT_CHAIN_SLUG;
  };

  async function findPool(query: string): Promise<{ row: ScreenerRow; chain: ChainSlug } | null> {
    for (const chain of chains) {
      const page = await fetchScreener({ q: query, limit: '1' }, chain);
      const row = page.data[0];
      if (row) return { row, chain };
    }
    return null;
  }

  bot.command('pools', async context => {
    const requested = context.match.trim().toLowerCase();
    const chain = (chains as readonly string[]).includes(requested) ? (requested as ChainSlug) : DEFAULT_CHAIN_SLUG;
    try {
      const { text, keyboard } = await renderPage('hot_fees', 0, chain);
      await context.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
    } catch {
      await context.reply(failure);
    }
  });

  bot.command('pool', async context => {
    const query = context.match.trim();
    if (!query) {
      await context.reply('Usage: /pool <pair or pool address>, for example /pool WETH/USDC');
      return;
    }
    if (query.length > 66 || /[<>]/.test(query)) {
      await context.reply('That does not look like a pair or pool address.');
      return;
    }
    try {
      const found = await findPool(ADDRESS.test(query) ? query.toLowerCase() : query);
      if (!found) {
        await context.reply('No matching pool found. Try a token symbol or the full pool address.');
        return;
      }
      await context.reply(formatPoolCard(found.row), {
        parse_mode: 'HTML',
        reply_markup: poolKeyboard(found.row, found.chain),
      });
    } catch {
      await context.reply(failure);
    }
  });

  // Callback data is `p:<chain><preset>:<cursor>`; the legacy `p:<preset>:<cursor>` form is still
  // accepted so buttons on older messages keep working (they target the default chain).
  bot.callbackQuery(/^p:(?:([rp]))?([hmfgtsd]):(\d{1,3})$/, async context => {
    const chain = allowedChain(context.match[1]);
    const preset = PRESET_CODES[context.match[2]!]!;
    if (!CHAIN_PRESETS[chain].includes(preset)) {
      await context.answerCallbackQuery({ text: 'That view is not available on this chain.', show_alert: true });
      return;
    }
    try {
      const { text, keyboard } = await renderPage(preset, Number(context.match[3]), chain);
      await context.editMessageText(text, { parse_mode: 'HTML', reply_markup: keyboard });
      await context.answerCallbackQuery();
    } catch {
      await context.answerCallbackQuery({ text: failure, show_alert: true });
    }
  });

  bot.callbackQuery(/^v:(?:([rp]):)?(0x[a-fA-F0-9]{40})$/, async context => {
    const chain = allowedChain(context.match[1]);
    try {
      const page = await fetchScreener({ q: context.match[2]!.toLowerCase(), limit: '1' }, chain);
      const row = page.data[0];
      if (!row) {
        await context.answerCallbackQuery({ text: 'Pool not found.', show_alert: true });
        return;
      }
      await context.reply(formatPoolCard(row), { parse_mode: 'HTML', reply_markup: poolKeyboard(row, chain) });
      await context.answerCallbackQuery();
    } catch {
      await context.answerCallbackQuery({ text: failure, show_alert: true });
    }
  });
}
