import { ImageResponse } from 'next/og';
import { formatUnits } from 'viem';

import { getLaunchpad, getPoolAssets } from '@/lib/api/server';

export const alt = 'Femeora launchpad historical activity';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const revalidate = 60;

const compact = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 2,
});

function amount(raw: string, decimals: number, symbol: string): string {
  const value = Number(formatUnits(BigInt(raw), decimals));
  return `${Number.isFinite(value) ? compact.format(value) : '0'} ${symbol}`;
}

export default async function LaunchpadOpenGraphImage({ params }: { params: { slug: string } }) {
  const [pad, assets] = await Promise.all([
    getLaunchpad(params.slug),
    getPoolAssets().then(result => result.data).catch(() => []),
  ]);
  const quote = assets.find(
    asset => asset.address.toLowerCase() === pad.quoteToken.toLowerCase(),
  );
  const quoteSymbol = quote?.symbol ?? 'QUOTE';
  const quoteDecimals = quote?.decimals ?? 18;
  const stats = [
    ['Volume', amount(pad.dashboard.volumeQuoteRaw, quoteDecimals, quoteSymbol)],
    ['Launchpad revenue', amount(pad.dashboard.launchpadRevenueRaw, quoteDecimals, quoteSymbol)],
    ['Tokens launched', String(pad.dashboard.launches)],
    ['Graduated', String(pad.dashboard.graduations)],
  ] as const;

  return new ImageResponse(
    <div
      style={{
        width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
        justifyContent: 'space-between', padding: '58px 64px', background: '#08090b',
        color: '#f2f3f5', fontFamily: 'monospace',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', fontSize: 23, letterSpacing: 5, color: '#c7cbd1' }}>
          FEMEORA · PROTECTED LAUNCHPAD
        </div>
        <div style={{ display: 'flex', color: '#55e696', fontSize: 18 }}>ROBINHOOD CHAIN · MAINNET</div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', fontSize: 60, letterSpacing: -2 }}>{pad.name}</div>
        <div style={{ display: 'flex', fontSize: 23, color: '#9298a1' }}>
          @{pad.xHandle ?? 'FemeoraApp'} · historical on-chain activity
        </div>
      </div>

      <div style={{ display: 'flex', gap: 18 }}>
        {stats.map(([label, value]) => (
          <div
            key={label}
            style={{
              flex: 1, display: 'flex', flexDirection: 'column', gap: 12,
              borderTop: '1px solid #34383e', paddingTop: 18,
            }}
          >
            <div style={{ color: '#777d86', fontSize: 15, letterSpacing: 2, textTransform: 'uppercase' }}>
              {label}
            </div>
            <div style={{ fontSize: 25 }}>{value}</div>
          </div>
        ))}
      </div>
    </div>,
    size,
  );
}
