export interface TokenMeta {
  symbol: string;
  name: string;
  logo: string | null;
}

const UNKNOWN_TOKEN: TokenMeta = { symbol: 'Token', name: 'Unverified token', logo: null };

const TOKENS_BY_ADDRESS: Readonly<Record<string, TokenMeta>> = {
  '0x8d949e9d5a2cd5d6dcfb27e461d3ac23aee5708c': {
    symbol: 'WETH',
    name: 'Wrapped Ether',
    logo: '/tokens/weth.png',
  },
  '0x7e955252e15c84f5768b83c41a71f9eba181802f': {
    symbol: 'USDG',
    name: 'Global Dollar',
    logo: '/tokens/usdg.png',
  },
  '0x0bd7d308f8e1639fab988df18a8011f41eacad73': {
    symbol: 'WETH',
    name: 'Wrapped Ether',
    logo: '/tokens/weth.png',
  },
  '0x5fc5360d0400a0fd4f2af552add042d716f1d168': {
    symbol: 'USDG',
    name: 'Global Dollar',
    logo: '/tokens/usdg.png',
  },
  // Plasma mainnet (chain 9745).
  '0x2d661c89d812261039af9764eceaaee884f5f67f': { symbol: 'USDC', name: 'USDC', logo: '/tokens/usdc.png' },
  '0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34': { symbol: 'USDe', name: 'Ethena USDe', logo: '/tokens/usde.png' },
  '0x9895d81bb462a195b4922ed7de0e3acd007c32cb': { symbol: 'WETH', name: 'Stargate Bridged WETH', logo: '/tokens/weth.png' },
  '0x6100e367285b01f48d07953803a2d8dca5d19873': { symbol: 'WXPL', name: 'Wrapped XPL', logo: '/tokens/xpl.png' },
  '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb': {
    symbol: 'USDT0',
    name: 'USDT0',
    logo: '/tokens/usdt0.png',
  },
};

const TOKENS_BY_SYMBOL: Readonly<Record<string, TokenMeta>> = {
  ETH: { symbol: 'ETH', name: 'Ether', logo: '/tokens/eth.png' },
  WETH: { symbol: 'WETH', name: 'Wrapped Ether', logo: '/tokens/weth.png' },
  USDG: { symbol: 'USDG', name: 'Global Dollar', logo: '/tokens/usdg.png' },
  USDT0: { symbol: 'USDT0', name: 'USDT0', logo: '/tokens/usdt0.png' },
  USDC: { symbol: 'USDC', name: 'USDC', logo: '/tokens/usdc.png' },
  USDE: { symbol: 'USDe', name: 'Ethena USDe', logo: '/tokens/usde.png' },
  XPL: { symbol: 'XPL', name: 'Plasma', logo: '/tokens/xpl.png' },
};

export function tokenMeta(token: string): TokenMeta {
  return TOKENS_BY_ADDRESS[token.toLowerCase()] ?? TOKENS_BY_SYMBOL[token.toUpperCase()] ?? UNKNOWN_TOKEN;
}

export function tokenSymbol(token: string): string {
  const meta = tokenMeta(token);
  return meta === UNKNOWN_TOKEN ? `${token.slice(0, 6)}…${token.slice(-4)}` : meta.symbol;
}
