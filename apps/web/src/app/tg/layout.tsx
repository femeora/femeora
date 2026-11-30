import type { ReactNode } from 'react';

/**
 * Telegram only exposes `window.Telegram.WebApp` (and `initData`) once its official SDK has run.
 * The script is deliberately synchronous so it executes before hydration, before any Mini App
 * screen reads `initData` in an effect.
 */
export default function TelegramLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-sync-scripts */}
      <script src="https://telegram.org/js/telegram-web-app.js" />
      {children}
    </>
  );
}
