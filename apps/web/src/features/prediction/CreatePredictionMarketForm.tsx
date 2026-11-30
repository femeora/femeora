'use client';

import { ApiPredictionMarketPreparationSchema } from '@fomeora/types';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { keccak256, parseUnits, stringToHex } from 'viem';

import { friendlyErrorMessage } from '@/components/feedback/friendlyError';
import { Button } from '@/components/ui/Button';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { browserApiRequest } from '@/lib/api/client';

const input = 'glass-control mt-2 min-h-11 w-full px-3 text-fg';

export function CreatePredictionMarketForm() {
  const wallet = useWallet();
  const router = useRouter();
  const tomorrow = new Date(Date.now() + 24 * 60 * 60_000);
  const nextWeek = new Date(Date.now() + 8 * 24 * 60 * 60_000);
  const localTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const [form, setForm] = useState({
    question: '',
    symbol: '',
    source: '',
    close: localTime(tomorrow),
    resolution: localTime(nextWeek),
    initialProbability: '50',
    collateralCap: '5000',
    baseFee: '0.5',
    maxTimeFee: '3',
    feeWindowHours: '72',
  });
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form, value: string) => {
    setReviewing(false);
    setForm(current => ({ ...current, [key]: value }));
  };

  const execute = async () => {
    if (!wallet.account) return void wallet.connect();
    if (wallet.config && wallet.chainId !== wallet.config.chainId) return void wallet.switchNetwork();
    setBusy(true);
    setError(null);
    try {
      const metadataHash = keccak256(stringToHex(JSON.stringify({ question: form.question.trim(), source: form.source.trim() })));
      const prepared = await browserApiRequest('/v1/markets/prepare', ApiPredictionMarketPreparationSchema, {
        method: 'POST',
        body: {
          walletAddress: wallet.account,
          question: form.question.trim(),
          symbol: form.symbol.trim().toUpperCase(),
          metadataHash,
          tickX18: '10000000000000000',
          initialActiveBin: Math.round(Number(form.initialProbability)),
          tradingCloseTime: new Date(form.close).toISOString(),
          resolutionDeadline: new Date(form.resolution).toISOString(),
          collateralCapRaw: parseUnits(form.collateralCap, 6).toString(),
          baseFeeBps: Math.round(Number(form.baseFee) * 100),
          maxTimeFeeBps: Math.round(Number(form.maxTimeFee) * 100),
          timeFeeWindowSeconds: Math.round(Number(form.feeWindowHours) * 3600),
        },
      });
      const hash = await sendPreparedTransaction(prepared.transaction, wallet.account);
      const receipt = await waitForWalletReceipt(hash);
      if (receipt.status !== 'success') throw new Error('MARKET_CREATION_FAILED');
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
        <label><span className="t-label text-muted">Market symbol</span><input className={input} value={form.symbol} onChange={e => set('symbol', e.target.value)} placeholder="ETH-5K-DEC26" /></label>
        <label><span className="t-label text-muted">Independent resolution source</span><input className={input} value={form.source} onChange={e => set('source', e.target.value)} placeholder="https://..." /></label>
        <label><span className="t-label text-muted">Trading closes</span><input className={input} type="datetime-local" value={form.close} onChange={e => set('close', e.target.value)} /></label>
        <label><span className="t-label text-muted">Resolution deadline</span><input className={input} type="datetime-local" value={form.resolution} onChange={e => set('resolution', e.target.value)} /></label>
        <label><span className="t-label text-muted">Initial YES probability · %</span><input className={input} type="number" min="1" max="99" step="1" value={form.initialProbability} onChange={e => set('initialProbability', e.target.value)} /></label>
        <label><span className="t-label text-muted">Market collateral cap · USDG</span><input className={input} inputMode="decimal" value={form.collateralCap} onChange={e => set('collateralCap', e.target.value)} /></label>
        <label><span className="t-label text-muted">Base fee · %</span><input className={input} inputMode="decimal" value={form.baseFee} onChange={e => set('baseFee', e.target.value)} /></label>
        <label><span className="t-label text-muted">Maximum time fee · %</span><input className={input} inputMode="decimal" value={form.maxTimeFee} onChange={e => set('maxTimeFee', e.target.value)} /></label>
        <label><span className="t-label text-muted">Time-fee window · hours</span><input className={input} inputMode="numeric" value={form.feeWindowHours} onChange={e => set('feeWindowHours', e.target.value)} /></label>
      </div>
      <div className="mt-6 border border-down/40 bg-down/5 p-4 text-sm leading-relaxed text-muted">
        Market creation is permissionless. The question, source, close time and edge cases must be unambiguous. Creation cannot be edited after confirmation.
      </div>
      {reviewing ? <div className="mt-5 border border-line bg-panel-2/50 p-4">
        <div className="flex items-center justify-between gap-4"><p className="t-label text-signal">Mainnet review</p><button type="button" className="text-xs text-muted underline" onClick={() => setReviewing(false)}>Edit</button></div>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2"><dt className="t-label text-muted">Question</dt><dd className="mt-1">{form.question.trim()}</dd></div>
          <div><dt className="t-label text-muted">YES starts at</dt><dd className="mt-1">{form.initialProbability}%</dd></div>
          <div><dt className="t-label text-muted">Collateral cap</dt><dd className="mt-1">{form.collateralCap} USDG</dd></div>
          <div><dt className="t-label text-muted">Trading closes</dt><dd className="mt-1">{new Date(form.close).toLocaleString()}</dd></div>
          <div><dt className="t-label text-muted">Resolution deadline</dt><dd className="mt-1">{new Date(form.resolution).toLocaleString()}</dd></div>
          <div><dt className="t-label text-muted">Fees</dt><dd className="mt-1">{form.baseFee}% base · up to {form.maxTimeFee}% time fee</dd></div>
          <div><dt className="t-label text-muted">Wallet cost</dt><dd className="mt-1">Network gas only · no USDG deposit</dd></div>
        </dl>
      </div> : null}
      {error ? <p className="mt-4 text-sm text-down">{error}</p> : null}
      <Button variant="primary" className="mt-5 w-full" disabled={busy || form.question.trim().length < 12 || !form.symbol || !form.source} onClick={() => reviewing ? void execute() : wallet.account ? setReviewing(true) : void wallet.connect()}>
        {busy ? 'Confirming market…' : wallet.account ? reviewing ? 'Create market on mainnet' : 'Review mainnet market' : 'Connect wallet'}
      </Button>
    </div>
  );
}
