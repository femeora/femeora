import type { Metadata } from 'next';

import { TelegramStartScreen } from '@/features/telegram/TelegramStartScreen';

export const metadata: Metadata = { title: 'Telegram · Femeora' };

export default function TelegramStartPage() {
  return <TelegramStartScreen />;
}
