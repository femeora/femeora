import { PLASMA_CHAIN_ID } from '@fomeora/types';
import type { Address } from 'viem';


export interface CuratedAsset {
  readonly address: Address;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
  readonly category: 'stablecoin' | 'crypto';
}

/**
 * Well-known tokens that must be selectable before any pool holds them. Addresses are public
 * constants; cross-check each on the chain explorer before a deployment relies on it.
 */
const CURATED: Readonly<Record<number, readonly CuratedAsset[]>> = {
  // Addresses come from CoinGecko's Plasma platform list and were each confirmed on-chain (symbol and decimals).
  [PLASMA_CHAIN_ID]: [
    { address: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', symbol: 'USDT0', name: 'USDT0', decimals: 6, category: 'stablecoin' },
    { address: '0x2d661c89d812261039af9764eceaaee884f5f67f', symbol: 'USDC', name: 'USDC', decimals: 6, category: 'stablecoin' },
    { address: '0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34', symbol: 'USDe', name: 'Ethena USDe', decimals: 18, category: 'stablecoin' },
    { address: '0x9895d81bb462a195b4922ed7de0e3acd007c32cb', symbol: 'WETH', name: 'Stargate Bridged WETH', decimals: 18, category: 'crypto' },
    { address: '0x6100e367285b01f48d07953803a2d8dca5d19873', symbol: 'WXPL', name: 'Wrapped XPL', decimals: 18, category: 'crypto' },
  ],
};

export function curatedAssets(chainId: number): readonly CuratedAsset[] {
  return CURATED[chainId] ?? [];
}
