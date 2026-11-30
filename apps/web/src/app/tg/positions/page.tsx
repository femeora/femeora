import type { Metadata } from 'next';

import { TelegramPositionsScreen } from '@/features/telegram/TelegramPositionsScreen';

export const metadata: Metadata = { title: 'Positions · Femeora' };

export default function TelegramPositionsPage() {
  return <TelegramPositionsScreen />;
}
