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
} as const;
type PresetKey = keyof typeof PRESETS;

const PAGE_SIZE = 5;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const PRESET_CODES: Record<string, PresetKey> = { h: 'hot_fees', m: 'most_called', f: 'fresh', g: 'just_graduated' };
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

function crowdingChip(value: ScreenerRow['crowding']) {
  return value === 'unavailable' ? '' : ` · crowding ${value}`;
}

export function formatPoolRow(row: ScreenerRow, index: number) {
  return [
    `<b>${index}. ${escapeHtml(row.pair)}</b> <i>${row.type}</i>`,
    `TVL ${formatCompact(row.tvlQuote)} · Vol 24h ${formatCompact(row.volume24hQuote)}`,
    `Fee/TVL 24h ${formatFeeTvl(row.feeTvl24h)} · Callouts ${row.callouts24h}${crowdingChip(row.crowding)}`,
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
  return async function fetchScreener(params: Record<string, string>): Promise<ScreenerResponse> {
    const url = new URL('/v1/pools/screener', input.apiBaseUrl);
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

function presetRow(active: PresetKey) {
  const keyboard = new InlineKeyboard();
  for (const key of Object.keys(PRESETS) as PresetKey[]) {
    keyboard.text(key === active ? `• ${PRESETS[key]}` : PRESETS[key], `p:${PRESET_TO_CODE[key]}:0`);
    if (key === 'most_called') keyboard.row();
  }
  return keyboard.row();
}

export function registerPoolCommands(
  bot: Bot,
  input: { webBaseUrl: string; apiBaseUrl: string; chainId: number; fetchScreener?: ReturnType<typeof createPoolsClient> },
) {
  const fetchScreener = input.fetchScreener ?? createPoolsClient({ apiBaseUrl: input.apiBaseUrl });
  const failure = 'Pool data is temporarily unavailable. Please try again in a moment.';

  async function renderPage(preset: PresetKey, cursor: number) {
    const page = await fetchScreener({ preset, limit: String(PAGE_SIZE), cursor: String(cursor) });
    const keyboard = presetRow(preset);
    if (page.data.length === 0) {
      return { text: `<b>${PRESETS[preset]}</b>\n\nNo pools match this view yet.`, keyboard };
    }
    page.data.forEach(row => {
      keyboard
        .text(`View ${row.pair}`, `v:${row.address}`)
        .webApp('LP', appUrl(input.webBaseUrl, '/tg/lp', { pool: row.address }))
        .row();
    });
    if (cursor > 0) keyboard.text('‹ Prev', `p:${PRESET_TO_CODE[preset]}:${Math.max(0, cursor - PAGE_SIZE)}`);
    if (page.nextCursor !== null) keyboard.text('Next ›', `p:${PRESET_TO_CODE[preset]}:${page.nextCursor}`);
    const text = [
      `<b>${PRESETS[preset]}</b> · page ${Math.floor(cursor / PAGE_SIZE) + 1}`,
      '',
      ...page.data.map((row, index) => formatPoolRow(row, cursor + index + 1)),
      '',
      '<i>Fee/TVL is a 24h historical ratio, not APY.</i>',
    ].join('\n\n');
    return { text, keyboard };
  }

  function poolKeyboard(row: ScreenerRow) {
    return new InlineKeyboard()
      .webApp('LP', appUrl(input.webBaseUrl, '/tg/lp', { pool: row.address }))
      .webApp('Callouts', appUrl(input.webBaseUrl, '/tg/callouts', { pool: row.address }))
      .url('Chart', appUrl(input.webBaseUrl, `/p/${input.chainId}/${row.address}`));
  }

  bot.command('pools', async context => {
    try {
      const { text, keyboard } = await renderPage('hot_fees', 0);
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
      const page = await fetchScreener({ q: ADDRESS.test(query) ? query.toLowerCase() : query, limit: '1' });
      const row = page.data[0];
      if (!row) {
        await context.reply('No matching pool found. Try a token symbol or the full pool address.');
        return;
      }
      await context.reply(formatPoolCard(row), { parse_mode: 'HTML', reply_markup: poolKeyboard(row) });
    } catch {
      await context.reply(failure);
    }
  });

  bot.callbackQuery(/^p:([hmfg]):(\d{1,3})$/, async context => {
    const preset = PRESET_CODES[context.match[1]!]!;
    try {
      const { text, keyboard } = await renderPage(preset, Number(context.match[2]));
      await context.editMessageText(text, { parse_mode: 'HTML', reply_markup: keyboard });
      await context.answerCallbackQuery();
    } catch {
      await context.answerCallbackQuery({ text: failure, show_alert: true });
    }
  });

  bot.callbackQuery(/^v:(0x[a-fA-F0-9]{40})$/, async context => {
    try {
      const page = await fetchScreener({ q: context.match[1]!.toLowerCase(), limit: '1' });
      const row = page.data[0];
      if (!row) {
        await context.answerCallbackQuery({ text: 'Pool not found.', show_alert: true });
        return;
      }
      await context.reply(formatPoolCard(row), { parse_mode: 'HTML', reply_markup: poolKeyboard(row) });
      await context.answerCallbackQuery();
    } catch {
      await context.answerCallbackQuery({ text: failure, show_alert: true });
    }
  });
}
