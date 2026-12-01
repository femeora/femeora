/**
 * Builds the Plasma governance batch: per-pool reserve caps for the test tokens and, once the launch
 * stack is deployed, the grant of the pool factory role to the Graduator.
 *
 * One Safe transaction delegate-calls MultiSendCallOnly, which makes one ProtocolTimelock.schedule call
 * per token, so each Safe owner signs once. After the 5-minute delay anyone can send each `execute`.
 * Read-only: it only reads the chain and writes apps/contracts/deployments/plasma-mainnet-token-caps.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { poolFactoryAbi } from '@fomeora/contracts-sdk';
import {
  concatHex,
  createPublicClient,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  http,
  keccak256,
  pad,
  parseAbi,
  parseUnits,
  size,
  toHex,
  type Address,
  type Hex,
} from 'viem';

const CHAIN_ID = 9745;
const DELAY_SECONDS = 300;
const MULTISEND_CALL_ONLY: Address = '0x9641d764fc13c8B624c04430C7356C1C7C8102e2';
const RPC_URL = process.env.PLASMA_RPC_URL ?? 'https://rpc.plasma.to';

/** Conservative per-pool reserve caps for manual mainnet testing; raise later through the same flow. */
const TOKENS: readonly { symbol: string; address: Address; decimals: number; cap: string }[] = [
  { symbol: 'USDT0', address: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', decimals: 6, cap: '5000' },
  { symbol: 'USDC', address: '0x2d661c89d812261039af9764eceaaee884f5f67f', decimals: 6, cap: '5000' },
  { symbol: 'USDe', address: '0x5d3a1ff2b6bab83b63cd9ad0787074081a52ef34', decimals: 18, cap: '5000' },
  { symbol: 'WETH', address: '0x9895d81bb462a195b4922ed7de0e3acd007c32cb', decimals: 18, cap: '2' },
  { symbol: 'WXPL', address: '0x6100e367285b01f48d07953803a2d8dca5d19873', decimals: 18, cap: '20000' },
];

const timelockAbi = parseAbi([
  'function schedule(address target, uint256 value, bytes data, bytes32 salt, uint48 delay)',
  'function execute(address target, uint256 value, bytes data, bytes32 salt) payable returns (bytes)',
  'function operationId(address target, uint256 value, bytes data, bytes32 salt) pure returns (bytes32)',
  'function proposer() view returns (address)',
  'function minDelay() view returns (uint48)',
]);
const safeAbi = parseAbi(['function nonce() view returns (uint256)', 'function getThreshold() view returns (uint256)']);
const multiSendAbi = parseAbi(['function multiSend(bytes transactions)']);
const launchPath = resolve(import.meta.dirname, '../../contracts/deployments/plasma-mainnet-launch.json');

const root = resolve(import.meta.dirname, '../../contracts/deployments');
const read = (file: string) => JSON.parse(readFileSync(resolve(root, file), 'utf8')) as Record<string, string>;
const deployment = read('plasma-mainnet.json');
const governance = read('plasma-mainnet-governance.json');
const safeManifest = read('plasma-mainnet-safe.json');
const factory = getAddress(deployment.poolFactory!);
const timelock = getAddress(governance.protocolTimelock!);
const safe = getAddress(safeManifest.address!);

const client = createPublicClient({ transport: http(RPC_URL) });
if ((await client.getChainId()) !== CHAIN_ID) throw new Error('RPC is not Plasma (9745)');
if ((await client.readContract({ address: timelock, abi: timelockAbi, functionName: 'proposer' })) !== safe) {
  throw new Error('Safe is not the timelock proposer');
}
if (Number(await client.readContract({ address: timelock, abi: timelockAbi, functionName: 'minDelay' })) !== DELAY_SECONDS) {
  throw new Error('Unexpected timelock delay');
}

const operations = [];
for (const token of TOKENS) {
  const code = await client.getCode({ address: token.address });
  if (!code || code === '0x') throw new Error(`${token.symbol} has no code on Plasma`);
  const cap = parseUnits(token.cap, token.decimals);
  const current = await client.readContract({ address: factory, abi: poolFactoryAbi, functionName: 'tokenReserveCaps', args: [token.address] });
  const data = encodeFunctionData({ abi: poolFactoryAbi, functionName: 'setTokenReserveCap', args: [token.address, cap] });
  const salt = keccak256(
    encodeAbiParameters(
      [{ type: 'string' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }],
      ['FOMEORA_TOKEN_CAP_V1', BigInt(CHAIN_ID), token.address, cap]
    )
  );
  const operationId = await client.readContract({ address: timelock, abi: timelockAbi, functionName: 'operationId', args: [factory, 0n, data, salt] });
  operations.push({
    symbol: token.symbol,
    kind: 'token-cap',
    token: getAddress(token.address),
    decimals: token.decimals,
    capHuman: token.cap,
    capRaw: cap.toString(),
    currentCapRaw: current.toString(),
    operationId,
    scheduleCalldata: encodeFunctionData({ abi: timelockAbi, functionName: 'schedule', args: [factory, 0n, data, salt, DELAY_SECONDS] }),
    executeCalldata: encodeFunctionData({ abi: timelockAbi, functionName: 'execute', args: [factory, 0n, data, salt] }),
  });
}

// Launch stack: the Graduator needs the pool factory's FACTORY_ROLE, granted through the timelock.
try {
  const launch = JSON.parse(readFileSync(launchPath, 'utf8')) as Record<string, string>;
  const data = launch.grantGraduatorFactoryRoleCalldata as Hex;
  const index = operations.length;
  const salt = keccak256(
    encodeAbiParameters(
      [{ type: 'string' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'address' }, { type: 'bytes32' }],
      ['FEMEORA_LAUNCH_V1', BigInt(CHAIN_ID), BigInt(index), factory, keccak256(data)]
    )
  );
  operations.push({
    symbol: 'Graduator FACTORY_ROLE',
    kind: 'grant-factory-role',
    token: getAddress(launch.graduator!),
    decimals: 0,
    capHuman: '',
    capRaw: '0',
    currentCapRaw: '0',
    operationId: await client.readContract({ address: timelock, abi: timelockAbi, functionName: 'operationId', args: [factory, 0n, data, salt] }),
    scheduleCalldata: encodeFunctionData({ abi: timelockAbi, functionName: 'schedule', args: [factory, 0n, data, salt, DELAY_SECONDS] }),
    executeCalldata: encodeFunctionData({ abi: timelockAbi, functionName: 'execute', args: [factory, 0n, data, salt] }),
  });
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

// MultiSend packing: operation(1) | to(20) | value(32) | dataLength(32) | data.
const packed = concatHex(
  operations.map(op =>
    concatHex([
      '0x00',
      timelock,
      pad(toHex(0n), { size: 32 }),
      pad(toHex(size(op.scheduleCalldata as Hex)), { size: 32 }),
      op.scheduleCalldata as Hex,
    ])
  )
);
const multiSendData = encodeFunctionData({ abi: multiSendAbi, functionName: 'multiSend', args: [packed] });
const nonce = await client.readContract({ address: safe, abi: safeAbi, functionName: 'nonce' });

const manifest = {
  chainId: CHAIN_ID,
  governanceSafe: safe,
  protocolTimelock: timelock,
  poolFactory: factory,
  multiSendCallOnly: MULTISEND_CALL_ONLY,
  delaySeconds: DELAY_SECONDS,
  threshold: Number(await client.readContract({ address: safe, abi: safeAbi, functionName: 'getThreshold' })),
  safeTransaction: {
    to: MULTISEND_CALL_ONLY,
    value: '0',
    data: multiSendData,
    operation: 1,
    safeTxGas: '0',
    baseGas: '0',
    gasPrice: '0',
    gasToken: '0x0000000000000000000000000000000000000000',
    refundReceiver: '0x0000000000000000000000000000000000000000',
    nonce: nonce.toString(),
  },
  operations,
};
writeFileSync(resolve(root, 'plasma-mainnet-token-caps.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote plasma-mainnet-token-caps.json: ${operations.length} operations, safe nonce ${nonce}`);
