import type { Metadata } from 'next';

import { BurnScreen } from '@/features/burn/components/BurnScreen';

export const metadata: Metadata = {
  title: 'FEM buyback & burn · Femeora',
  description: 'Verify Femeora protocol fee buybacks and FEM burns on Robinhood Chain mainnet.',
};

export default function BurnPage() {
  return <BurnScreen />;
}
