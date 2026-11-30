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
  [PLASMA_CHAIN_ID]: [
    {
      address: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb',
      symbol: 'USDT0',
      name: 'USDT0',
      decimals: 6,
      category: 'stablecoin',
    },
  ],
};

export function curatedAssets(chainId: number): readonly CuratedAsset[] {
  return CURATED[chainId] ?? [];
}
