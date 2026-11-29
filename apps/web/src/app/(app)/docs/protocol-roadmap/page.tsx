import type { Metadata } from 'next';

import { BriefV4Info } from '@/features/docs/BriefV4Info';

export const metadata: Metadata = {
  title: 'Protocol Roadmap · Femeora',
  description:
    'Femeora Tail Fee safety, migration, FEM buyback and burn, revenue metrics and protocol roadmap.',
};

export default function ProtocolRoadmapPage() {
  return <BriefV4Info />;
}
