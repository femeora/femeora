'use client';

import { ApiPredictionMarketPreparationSchema } from '@fomeora/types';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { keccak256, parseUnits, stringToHex } from 'viem';

import { friendlyErrorMessage } from '@/components/feedback/friendlyError';
import { useToast } from '@/components/feedback/toast';
import { Button } from '@/components/ui/Button';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';

const input = 'glass-control mt-2 min-h-11 w-full px-3 text-fg';
const utcInputValue = (date: Date) => date.toISOString().slice(0, 16);
const utcDate = (value: string) => new Date(`${value}:00Z`);
const formatUtc = (value: string) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(utcDate(value)) + ' UTC';
const symbolStopWords = new Set([
  'A', 'AN', 'AND', 'AT', 'BE', 'BY', 'IS', 'ON', 'OR', 'THE', 'TO', 'WILL',
]);
const marketSymbolFromQuestion = (question: string) =>
  question
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(part => part && !symbolStopWords.has(part))
    .slice(0, 4)
    .join('-')
    .slice(0, 24);

export function CreatePredictionMarketForm() {
  const wallet = useWallet();
  const showResult = useToast(state => state.show);
  const router = useRouter();
  const tomorrow = new Date(Date.now() + 24 * 60 * 60_000);
  const nextWeek = new Date(Date.now() + 8 * 24 * 60 * 60_000);
  const [form, setForm] = useState({
    question: '',
    symbol: '',
    source: '',
    logoUrl: '',
    close: utcInputValue(tomorrow),
    resolution: utcInputValue(nextWeek),
    initialProbability: '50',
    collateralCap: '5000',
    baseFee: '0.5',
    maxTimeFee: '3',
    feeWindowHours: '72',
  });
  const [symbolMode, setSymbolMode] = useState<'auto' | 'manual'>('auto');
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closeAt = utcDate(form.close).getTime();
  const resolutionAt = utcDate(form.resolution).getTime();
  const timingValid = Number.isFinite(closeAt) && closeAt > Date.now() && Number.isFinite(resolutionAt) && resolutionAt > closeAt;
  const set = (key: keyof typeof form, value: string) => {
    setReviewing(false);
    setForm(current => ({
      ...current,
      [key]: value,
      ...(key === 'question' && symbolMode === 'auto'
        ? { symbol: marketSymbolFromQuestion(value) }
        : {}),
    }));
  };

  const execute = async () => {
    if (!wallet.account) return void wallet.connect();
    if (wallet.config && wallet.chainId !== wallet.config.chainId) return void wallet.switchNetwork();
    setBusy(true);
    setError(null);
    try {
      const metadataHash = keccak256(stringToHex(JSON.stringify({
        question: form.question.trim(),
        symbol: form.symbol.trim().toUpperCase(),
        source: form.source.trim(),
        logoUrl: form.logoUrl.trim() || null,
      })));
      const prepared = await browserApiRequest('/v1/markets/prepare', ApiPredictionMarketPreparationSchema, {
        method: 'POST',
        body: {
          walletAddress: wallet.account,
          question: form.question.trim(),
          symbol: form.symbol.trim().toUpperCase(),
          metadataHash,
          resolutionSource: form.source.trim(),
          ...(form.logoUrl.trim() ? { logoUrl: form.logoUrl.trim() } : {}),
          tickX18: '10000000000000000',
          initialActiveBin: Math.round(Number(form.initialProbability)),
          tradingCloseTime: utcDate(form.close).toISOString(),
          resolutionDeadline: utcDate(form.resolution).toISOString(),
          collateralCapRaw: parseUnits(form.collateralCap, 6).toString(),
          baseFeeBps: Math.round(Number(form.baseFee) * 100),
          maxTimeFeeBps: Math.round(Number(form.maxTimeFee) * 100),
          timeFeeWindowSeconds: Math.round(Number(form.feeWindowHours) * 3600),
        },
      });
      const hash = await sendPreparedTransaction(prepared.transaction, wallet.account);
      const receipt = await waitForWalletReceipt(hash);
      if (receipt.status !== 'success') throw new Error('MARKET_CREATION_FAILED');
      showResult('Your prediction market is confirmed on Robinhood Chain.', {
        title: 'Market created',
        tone: 'success',
        transactionHash: hash,
        ...(wallet.config ? { explorerUrl: wallet.config.explorerUrl } : {}),
      });
      router.push('/markets');
      router.refresh();
    } catch (cause) {
      setError(friendlyErrorMessage(cause instanceof Error ? cause.message : 'MARKET_CREATION_FAILED'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="glass mx-auto max-w-4xl p-5 md:p-7">
      <div className="grid gap-5 md:grid-cols-2">
        <label className="md:col-span-2"><span className="t-label text-muted">Resolvable question</span><input className={input} value={form.question} onChange={e => set('question', e.target.value)} placeholder="Will ETH close above $5,000 on December 31, 2026?" /></label>
        <label>
          <span className="flex items-center justify-between gap-3">
            <span className="t-label text-muted">Market symbol</span>
            <span className="flex overflow-hidden border border-line text-[10px] uppercase tracking-wider">
              <button type="button" className={`px-2 py-1 ${symbolMode === 'auto' ? 'bg-fg text-bg' : 'text-muted'}`} onClick={() => { setSymbolMode('auto'); set('symbol', marketSymbolFromQuestion(form.question)); }}>Auto</button>
              <button type="button" className={`border-l border-line px-2 py-1 ${symbolMode === 'manual' ? 'bg-fg text-bg' : 'text-muted'}`} onClick={() => setSymbolMode('manual')}>Manual</button>
            </span>
          </span>
          <input className={input} value={form.symbol} readOnly={symbolMode === 'auto'} onChange={e => set('symbol', e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24))} placeholder="ETH-5K-DEC26" />
          <span className="mt-1 block text-[10px] uppercase tracking-wider text-muted">{symbolMode === 'auto' ? 'Generated from the question' : '2–24 characters · letters, numbers and hyphens'}</span>
        </label>
        <label><span className="t-label text-muted">Independent resolution source</span><input className={input} type="url" value={form.source} onChange={e => set('source', e.target.value)} placeholder="https://..." /></label>
        <label className="md:col-span-2">
          <span className="t-label text-muted">Market logo URL · optional</span>
          <div className="mt-2 flex items-center gap-3">
            {form.logoUrl ? <img src={form.logoUrl} alt="Market logo preview" className="size-12 rounded-full border border-line object-cover" /> : null}
            <input className="glass-control min-h-11 min-w-0 flex-1 px-3 text-fg" type="url" value={form.logoUrl} onChange={e => set('logoUrl', e.target.value)} placeholder="https://.../market-logo.png" />
          </div>
          <span className="mt-1 block text-[10px] uppercase tracking-wider text-muted">HTTPS image shown on Markets, market detail, and Feed cards</span>
        </label>
        <label><span className="t-label text-muted">Trading closes · UTC</span><input className={input} type="datetime-local" value={form.close} min={utcInputValue(new Date())} onChange={e => set('close', e.target.value)} /><span className="mt-1 block text-[10px] uppercase tracking-wider text-muted">Entered and stored in UTC</span></label>
        <label><span className="t-label text-muted">Resolution deadline · UTC</span><input className={input} type="datetime-local" value={form.resolution} min={form.close} onChange={e => set('resolution', e.target.value)} /><span className="mt-1 block text-[10px] uppercase tracking-wider text-muted">Must be after trading closes</span></label>
        <label><span className="t-label text-muted">Initial YES probability · %</span><input className={input} type="number" min="1" max="99" step="1" value={form.initialProbability} onChange={e => set('initialProbability', e.target.value)} /></label>
        <label><span className="t-label text-muted">Market collateral cap · USDG</span><input className={input} inputMode="decimal" value={form.collateralCap} onChange={e => set('collateralCap', e.target.value)} /></label>
        <label><span className="t-label text-muted">Base fee · %</span><input className={input} inputMode="decimal" value={form.baseFee} onChange={e => set('baseFee', e.target.value)} /></label>
        <label><span className="t-label text-muted">Maximum time fee · %</span><input className={input} inputMode="decimal" value={form.maxTimeFee} onChange={e => set('maxTimeFee', e.target.value)} /></label>
        <label><span className="t-label text-muted">Time-fee window · hours</span><input className={input} inputMode="numeric" value={form.feeWindowHours} onChange={e => set('feeWindowHours', e.target.value)} /></label>
      </div>
      {reviewing ? <div className="mt-5 border border-line bg-panel-2/50 p-4">
        <div className="flex items-center justify-between gap-4"><p className="t-label text-signal">Mainnet review</p><button type="button" className="text-xs text-muted underline" onClick={() => setReviewing(false)}>Edit</button></div>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2"><dt className="t-label text-muted">Question</dt><dd className="mt-1">{form.question.trim()}</dd></div>
          <div><dt className="t-label text-muted">Market symbol</dt><dd className="mt-1">{form.symbol}</dd></div>
          <div><dt className="t-label text-muted">Market logo</dt><dd className="mt-1">{form.logoUrl.trim() ? 'Custom logo attached' : 'Femeora market icon'}</dd></div>
          <div><dt className="t-label text-muted">YES starts at</dt><dd className="mt-1">{form.initialProbability}%</dd></div>
          <div><dt className="t-label text-muted">Collateral cap</dt><dd className="mt-1">{form.collateralCap} USDG</dd></div>
          <div><dt className="t-label text-muted">Trading closes</dt><dd className="mt-1">{formatUtc(form.close)}</dd></div>
          <div><dt className="t-label text-muted">Resolution deadline</dt><dd className="mt-1">{formatUtc(form.resolution)}</dd></div>
          <div><dt className="t-label text-muted">Fees</dt><dd className="mt-1">{form.baseFee}% base · up to {form.maxTimeFee}% time fee</dd></div>
          <div><dt className="t-label text-muted">Wallet cost</dt><dd className="mt-1">Network gas only · no USDG deposit</dd></div>
        </dl>
      </div> : null}
      {!timingValid ? <p className="mt-4 text-sm text-down">Trading close must be in the future, and the resolution deadline must be later. All times use UTC.</p> : null}
      {error ? <p className="mt-4 text-sm text-down">{error}</p> : null}
      <Button variant="primary" className="mt-5 w-full" disabled={busy || !timingValid || form.question.trim().length < 12 || !form.symbol || !form.source.startsWith('https://') || Boolean(form.logoUrl && !form.logoUrl.startsWith('https://'))} onClick={() => reviewing ? void execute() : wallet.account ? setReviewing(true) : void wallet.connect()}>
        {busy ? 'Confirming market…' : wallet.account ? reviewing ? 'Create market on mainnet' : 'Review mainnet market' : 'Connect wallet'}
      </Button>
    </div>
  );
}
