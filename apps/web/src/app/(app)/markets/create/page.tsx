import type { Metadata } from 'next';

import { CreatePredictionMarketForm } from '@/features/prediction/CreatePredictionMarketForm';

export const metadata: Metadata = { title: 'Create prediction market · Femeora' };

export default function CreatePredictionMarketPage() {
  return (
    <section className="px-gutter py-8">
      <header className="mx-auto max-w-4xl border-b border-line pb-6">
        <p className="t-label text-signal">Permissionless mainnet flow</p>
        <h1 className="mt-2 text-3xl font-medium">Create a binary market</h1>
        <p className="mt-2 max-w-2xl text-muted">Deploy one conditional vault, YES and NO outcome tokens, a linear-bin pool and its router in one transaction.</p>
      </header>
      <div className="mt-6"><CreatePredictionMarketForm /></div>
    </section>
  );
}
