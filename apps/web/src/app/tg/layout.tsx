import { CHAINS } from '@fomeora/types';
import type { ReactNode } from 'react';

// Runs before hydration so the Mini App's first API call already targets the chain named in the
// bot's link (`/tg/lp?pool=0x…&chain=plasma`). Only known chain slugs are accepted.
const CHAIN_FROM_URL = `(function(){try{var k=${JSON.stringify(Object.keys(CHAINS))};var m=location.search.match(/[?&]chain=([a-z]+)/);if(m&&k.indexOf(m[1])>-1)document.cookie="femeora_chain="+m[1]+"; path=/; max-age=31536000; samesite=lax"}catch(e){}})();`;

/**
 * Telegram only exposes `window.Telegram.WebApp` (and `initData`) once its official SDK has run.
 * The script is deliberately synchronous so it executes before hydration, before any Mini App
 * screen reads `initData` in an effect.
 */
export default function TelegramLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: CHAIN_FROM_URL }} />
      {/* eslint-disable-next-line @next/next/no-sync-scripts */}
      <script src="https://telegram.org/js/telegram-web-app.js" />
      {children}
    </>
  );
}
