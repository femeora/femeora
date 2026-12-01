import { ApiPreparedTransactionSchema, type ApiPreparedTransaction } from '@fomeora/types';
import {
  createPublicClient,
  custom,
  decodeFunctionResult,
  encodeFunctionData,
  formatUnits,
  http,
  isAddress,
  parseAbi,
  type Hex,
} from 'viem';

const erc20BalanceAbi = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
]);

export interface Eip1193Provider {
  request(args: { method: string; params?: readonly unknown[] }): Promise<unknown>;
  connect?(options?: {
    optionalChains?: number[];
    rpcMap?: Record<number, string>;
  }): Promise<void>;
  providers?: Eip1193Provider[];
  isMetaMask?: boolean;
  isRabby?: boolean;
  isCoinbaseWallet?: boolean;
  on?(
    event: 'accountsChanged' | 'chainChanged' | 'disconnect',
    listener: (...args: unknown[]) => void
  ): void;
  removeListener?(
    event: 'accountsChanged' | 'chainChanged' | 'disconnect',
    listener: (...args: unknown[]) => void
  ): void;
  disconnect?(): Promise<void>;
}

export type WalletConnectSettings = {
  projectId: string;
  rpcUrl: string;
  chainId: number;
  chainName: string;
};

export type WalletSnapshot = {
  account: `0x${string}` | null;
  chainId: number | null;
};

export class WalletAdapterError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'WalletAdapterError';
  }
}

const WALLET_REQUEST_TIMEOUT_MS = 30_000;
let selectedProvider: Eip1193Provider | null = null;
let walletConnectProvider: Eip1193Provider | null = null;
let receiptRpcUrl: string | null = null;

export function configureTransactionReceiptRpc(rpcUrl: string | null) {
  receiptRpcUrl = rpcUrl;
}

const WALLETCONNECT_METHODS = [
  'eth_accounts',
  'eth_requestAccounts',
  'eth_sendTransaction',
  'personal_sign',
  'eth_signTypedData',
  'eth_signTypedData_v4',
  'wallet_addEthereumChain',
  'wallet_switchEthereumChain',
];

async function resolveWalletConnectProvider(settings: WalletConnectSettings) {
  if (walletConnectProvider) return walletConnectProvider;
  const { default: EthereumProvider } = await import('@walletconnect/ethereum-provider');
  const provider = await EthereumProvider.init({
    projectId: settings.projectId,
    // Robinhood Chain is optional during pairing so wallets that do not yet
    // list it natively can still connect and add/switch to it afterwards.
    optionalChains: [settings.chainId],
    optionalMethods: WALLETCONNECT_METHODS,
    rpcMap: { [settings.chainId]: settings.rpcUrl },
    showQrModal: true,
    disableProviderPing: true,
    metadata: {
      name: 'Femeora',
      description: 'Liquidity, launchpads, and proof-backed callouts on Robinhood Chain.',
      url: window.location.origin,
      icons: [`${window.location.origin}/icon.png`],
    },
  });
  walletConnectProvider = provider as Eip1193Provider;
  return walletConnectProvider;
}

async function discardWalletConnectProvider(provider: Eip1193Provider) {
  if (provider.disconnect) await provider.disconnect().catch(() => undefined);
  if (selectedProvider === provider) selectedProvider = null;
  if (walletConnectProvider === provider) walletConnectProvider = null;
}

export async function restoreWalletConnect(settings: WalletConnectSettings) {
  const provider = await resolveWalletConnectProvider(settings);
  const snapshot = await readWalletSnapshot(provider);
  if (!snapshot.account) return null;
  selectedProvider = provider;
  return { provider, snapshot };
}

export async function connectWallet(
  settings?: WalletConnectSettings | null,
  source: 'auto' | 'injected' | 'walletconnect' = 'auto',
): Promise<WalletSnapshot> {
  if (source === 'auto' && selectedProvider) {
    const active = await readWalletSnapshot(selectedProvider).catch(() => null);
    if (active?.account) return active;
  }
  const injected = preferredProvider(providerCandidates());
  if (source !== 'walletconnect' && injected) return connectInjectedWallet(injected);
  if (source === 'injected') throw new WalletAdapterError('WALLET_PROVIDER_NOT_FOUND');
  if (!settings) throw new WalletAdapterError('WALLETCONNECT_NOT_CONFIGURED');
  const provider = await resolveWalletConnectProvider(settings);
  try {
    if (provider.connect) {
      await provider.connect({
        optionalChains: [settings.chainId],
        rpcMap: { [settings.chainId]: settings.rpcUrl },
      });
    } else {
      await provider.request({ method: 'eth_requestAccounts' });
    }
    const snapshot = await readWalletSnapshot(provider);
    if (!snapshot.account) throw new WalletAdapterError('WALLET_ACCOUNT_REQUIRED');
    selectedProvider = provider;
    return snapshot;
  } catch (error) {
    const errorCode = providerErrorCode(error);
    await discardWalletConnectProvider(provider);
    if (error instanceof WalletAdapterError) throw error;
    if (errorCode === 4001) throw new WalletAdapterError('WALLET_REQUEST_REJECTED');
    if (errorCode === -32_002) throw new WalletAdapterError('WALLET_REQUEST_PENDING');
    throw new WalletAdapterError('WALLET_CONNECTION_FAILED');
  }
}

function providerErrorCode(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  if ('code' in error && typeof error.code === 'number') return error.code;
  if ('error' in error) return providerErrorCode(error.error);
  if ('cause' in error) return providerErrorCode(error.cause);
  return null;
}

function providerCandidates(): Eip1193Provider[] {
  if (typeof window === 'undefined') return [];
  const injected = (window as typeof window & { ethereum?: Eip1193Provider }).ethereum;
  if (!injected) return [];
  const candidates =
    Array.isArray(injected.providers) && injected.providers.length > 0
      ? injected.providers
      : [injected];
  return [...new Set(candidates)];
}

function preferredProvider(candidates: readonly Eip1193Provider[]): Eip1193Provider | null {
  return (
    candidates.find(provider => provider.isRabby) ??
    candidates.find(provider => provider.isMetaMask) ??
    candidates.find(provider => provider.isCoinbaseWallet) ??
    candidates[0] ??
    null
  );
}

async function requestWithTimeout<T>(request: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new WalletAdapterError('WALLET_REQUEST_TIMEOUT')),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function resolveInjectedProvider(): Promise<Eip1193Provider | null> {
  if (selectedProvider) return selectedProvider;
  const candidates = providerCandidates();
  for (const provider of candidates) {
    try {
      const accounts = await requestWithTimeout(
        provider.request({ method: 'eth_accounts' }),
        2_000
      );
      if (Array.isArray(accounts) && accounts.length > 0) {
        selectedProvider = provider;
        return provider;
      }
    } catch {
      // A broken extension must not prevent another injected provider from connecting.
    }
  }
  selectedProvider = preferredProvider(candidates);
  return selectedProvider;
}

export function injectedProvider(): Eip1193Provider | null {
  if (selectedProvider) return selectedProvider;
  selectedProvider = preferredProvider(providerCandidates());
  return selectedProvider;
}

export async function readWalletSnapshot(provider: Eip1193Provider): Promise<WalletSnapshot> {
  const [accountsValue, chainValue] = await Promise.all([
    provider.request({ method: 'eth_accounts' }),
    provider.request({ method: 'eth_chainId' }),
  ]);
  const accounts = Array.isArray(accountsValue) ? accountsValue : [];
  const account = typeof accounts[0] === 'string' && isAddress(accounts[0]) ? accounts[0] : null;
  const chainId =
    typeof chainValue === 'string' && /^0x[0-9a-fA-F]+$/.test(chainValue)
      ? Number.parseInt(chainValue, 16)
      : null;
  return { account, chainId };
}

export async function connectInjectedWallet(
  provider?: Eip1193Provider | null,
  timeoutMs = WALLET_REQUEST_TIMEOUT_MS
): Promise<WalletSnapshot> {
  const target = provider ?? (await resolveInjectedProvider());
  if (!target) throw new WalletAdapterError('WALLET_PROVIDER_NOT_FOUND');
  try {
    await requestWithTimeout(target.request({ method: 'eth_requestAccounts' }), timeoutMs);
    const snapshot = await requestWithTimeout(readWalletSnapshot(target), timeoutMs);
    if (!snapshot.account) throw new WalletAdapterError('WALLET_ACCOUNT_REQUIRED');
    selectedProvider = target;
    return snapshot;
  } catch (error) {
    if (error instanceof WalletAdapterError) throw error;
    const errorCode = providerErrorCode(error);
    if (errorCode === 4001) throw new WalletAdapterError('WALLET_REQUEST_REJECTED');
    if (errorCode === -32_002) throw new WalletAdapterError('WALLET_REQUEST_PENDING');
    throw new WalletAdapterError('WALLET_CONNECTION_FAILED');
  }
}

export async function disconnectWallet(provider = injectedProvider()): Promise<void> {
  if (!provider) return;
  if (provider === walletConnectProvider && provider.disconnect) {
    await provider.disconnect().catch(() => undefined);
    selectedProvider = null;
    walletConnectProvider = null;
    return;
  }
  try {
    await provider.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] });
  } catch {
    // Some EIP-1193 wallets do not implement permission revocation. Clearing
    // Fomeora's local connection still disconnects the current UI session.
  }
  selectedProvider = null;
}

/** Backwards-compatible injected disconnect used by adapter unit tests and older callers. */
export const disconnectInjectedWallet = disconnectWallet;

/** Native gas-token balance in wei, or null when the wallet cannot answer. */
export async function readNativeBalance(
  account: `0x${string}`,
  provider = injectedProvider()
): Promise<bigint | null> {
  if (!provider) return null;
  try {
    const value = await provider.request({ method: 'eth_getBalance', params: [account, 'latest'] });
    return typeof value === 'string' && /^0x[0-9a-fA-F]+$/.test(value) ? BigInt(value) : null;
  } catch {
    return null;
  }
}

export async function readErc20Balance(
  token: string,
  account: `0x${string}`,
  provider = injectedProvider()
): Promise<{ raw: bigint; decimals: number; formatted: string }> {
  if (!provider || !isAddress(token)) throw new WalletAdapterError('TOKEN_BALANCE_UNAVAILABLE');
  try {
    const [balanceResult, decimalsResult] = await Promise.all([
      provider.request({
        method: 'eth_call',
        params: [
          {
            to: token,
            data: encodeFunctionData({
              abi: erc20BalanceAbi,
              functionName: 'balanceOf',
              args: [account],
            }),
          },
          'latest',
        ],
      }),
      provider.request({
        method: 'eth_call',
        params: [
          {
            to: token,
            data: encodeFunctionData({ abi: erc20BalanceAbi, functionName: 'decimals' }),
          },
          'latest',
        ],
      }),
    ]);
    if (typeof balanceResult !== 'string' || typeof decimalsResult !== 'string') {
      throw new Error('INVALID_TOKEN_BALANCE_RESPONSE');
    }
    const raw = decodeFunctionResult({
      abi: erc20BalanceAbi,
      functionName: 'balanceOf',
      data: balanceResult as Hex,
    });
    const decimals = Number(
      decodeFunctionResult({
        abi: erc20BalanceAbi,
        functionName: 'decimals',
        data: decimalsResult as Hex,
      })
    );
    return { raw, decimals, formatted: formatUnits(raw, decimals) };
  } catch {
    throw new WalletAdapterError('TOKEN_BALANCE_UNAVAILABLE');
  }
}

/** Public chain metadata a wallet needs to add an unknown network. Never contains a private RPC URL. */
export interface AddChainParams {
  chainId: number;
  chainName: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrl: string;
  explorerUrl: string;
}

export async function switchInjectedChain(
  expectedChainId: number,
  provider = injectedProvider(),
  addChain?: AddChainParams
): Promise<void> {
  if (!provider) throw new WalletAdapterError('WALLET_PROVIDER_NOT_FOUND');
  const hexChainId = `0x${expectedChainId.toString(16)}`;
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
  } catch (error) {
    const code = providerErrorCode(error);
    if (code === 4001) throw new WalletAdapterError('CHAIN_SWITCH_REJECTED');
    if (code !== 4902) throw new WalletAdapterError('CHAIN_SWITCH_FAILED');
    // Unknown chain: offer to add it using public metadata only (the RPC is the public endpoint).
    if (!addChain) throw new WalletAdapterError('CHAIN_NOT_ADDED');
    try {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexChainId,
            chainName: addChain.chainName,
            nativeCurrency: addChain.nativeCurrency,
            rpcUrls: [addChain.rpcUrl],
            blockExplorerUrls: [addChain.explorerUrl],
          },
        ],
      });
    } catch (addError) {
      if (providerErrorCode(addError) === 4001) throw new WalletAdapterError('CHAIN_SWITCH_REJECTED');
      throw new WalletAdapterError('CHAIN_NOT_ADDED');
    }
  }
}

export async function signWalletMessage(
  message: string,
  account: `0x${string}`,
  provider = injectedProvider()
): Promise<Hex> {
  if (!provider) throw new WalletAdapterError('WALLET_PROVIDER_NOT_FOUND');
  try {
    const signature = await provider.request({
      method: 'personal_sign',
      params: [message, account],
    });
    if (typeof signature !== 'string' || !/^0x[a-fA-F0-9]{130}$/.test(signature)) {
      throw new WalletAdapterError('WALLET_SIGNATURE_INVALID');
    }
    return signature as Hex;
  } catch (error) {
    if (error instanceof WalletAdapterError) throw error;
    if (providerErrorCode(error) === 4001) throw new WalletAdapterError('WALLET_REQUEST_REJECTED');
    throw new WalletAdapterError('WALLET_SIGNATURE_FAILED');
  }
}

export async function sendPreparedTransaction(
  transaction: ApiPreparedTransaction,
  account: `0x${string}`,
  provider = injectedProvider()
): Promise<Hex> {
  if (!provider) throw new WalletAdapterError('WALLET_PROVIDER_NOT_FOUND');
  const prepared = ApiPreparedTransactionSchema.parse(transaction);
  const snapshot = await readWalletSnapshot(provider);
  if (snapshot.chainId !== prepared.chainId) throw new WalletAdapterError('WRONG_NETWORK');
  if (snapshot.account?.toLowerCase() !== account.toLowerCase()) {
    throw new WalletAdapterError('WALLET_ACCOUNT_CHANGED');
  }
  const transactionRequest = {
    from: account,
    to: prepared.to,
    data: prepared.data,
    value: prepared.value,
  };
  let gas: bigint;
  let gasPrice: bigint;
  let balance: bigint;
  try {
    const [gasValue, gasPriceValue, balanceValue] = await Promise.all([
      prepared.gas
        ? Promise.resolve(prepared.gas)
        : provider.request({ method: 'eth_estimateGas', params: [transactionRequest] }),
      provider.request({ method: 'eth_gasPrice' }),
      provider.request({ method: 'eth_getBalance', params: [account, 'latest'] }),
    ]);
    if (
      typeof gasValue !== 'string' ||
      !/^0x[0-9a-fA-F]+$/.test(gasValue) ||
      typeof gasPriceValue !== 'string' ||
      !/^0x[0-9a-fA-F]+$/.test(gasPriceValue) ||
      typeof balanceValue !== 'string' ||
      !/^0x[0-9a-fA-F]+$/.test(balanceValue)
    ) {
      throw new Error('INVALID_GAS_PREFLIGHT_RESPONSE');
    }
    gas = BigInt(gasValue);
    gasPrice = BigInt(gasPriceValue);
    balance = BigInt(balanceValue);
  } catch {
    throw new WalletAdapterError('GAS_ESTIMATE_FAILED');
  }
  if (balance < BigInt(prepared.value) + gas * gasPrice) {
    throw new WalletAdapterError('INSUFFICIENT_GAS_BALANCE');
  }
  try {
    const hash = await provider.request({
      method: 'eth_sendTransaction',
      params: [
        {
          from: account,
          to: prepared.to,
          data: prepared.data,
          value: prepared.value,
          gas: `0x${gas.toString(16)}`,
        },
      ],
    });
    if (typeof hash !== 'string' || !/^0x[a-fA-F0-9]{64}$/.test(hash)) {
      throw new WalletAdapterError('TRANSACTION_HASH_INVALID');
    }
    return hash as Hex;
  } catch (error) {
    if (error instanceof WalletAdapterError) throw error;
    if (providerErrorCode(error) === 4001) throw new WalletAdapterError('TRANSACTION_REJECTED');
    throw new WalletAdapterError('TRANSACTION_SEND_FAILED');
  }
}

export async function waitForWalletReceipt(hash: Hex, provider = injectedProvider()) {
  if (!provider) throw new WalletAdapterError('WALLET_PROVIDER_NOT_FOUND');
  try {
    const receipt = await createPublicClient({ transport: custom(provider) })
      .waitForTransactionReceipt({ hash });
    if (receipt.status === 'success' || !receiptRpcUrl) return receipt;
  } catch (error) {
    if (!receiptRpcUrl) throw error;
  }
  return createPublicClient({ transport: http(receiptRpcUrl!) })
    .waitForTransactionReceipt({ hash });
}

export function subscribeWallet(
  provider: Eip1193Provider,
  refresh: () => void,
  disconnected: () => void
): () => void {
  const onAccounts = () => refresh();
  const onChain = () => refresh();
  const onDisconnect = () => disconnected();
  provider.on?.('accountsChanged', onAccounts);
  provider.on?.('chainChanged', onChain);
  provider.on?.('disconnect', onDisconnect);
  return () => {
    provider.removeListener?.('accountsChanged', onAccounts);
    provider.removeListener?.('chainChanged', onChain);
    provider.removeListener?.('disconnect', onDisconnect);
  };
}
