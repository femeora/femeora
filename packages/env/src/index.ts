import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { ALLOWED_CHAIN_IDS } from '@fomeora/types';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

const networkSchema = z.enum(['testnet', 'mainnet']);
const PLACEHOLDER = /(?:change[_-]?me|replace[_-]?me|your[_-]|example\.com|<[^>]+>|\$\{[^}]+\})/i;

const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);
const configuredString = z
  .string()
  .min(1)
  .refine(value => !PLACEHOLDER.test(value), 'placeholder value is not allowed');
const configuredUrl = z
  .string()
  .min(1)
  .url()
  .refine(value => !PLACEHOLDER.test(value), 'placeholder value is not allowed');
const optionalUrl = z.preprocess(emptyToUndefined, configuredUrl.optional());
const optionalAddress = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/)
    .refine(value => !/^0x0{40}$/i.test(value), 'zero address is not allowed')
    .optional()
);

const commonSchema = z.object({
  APP_NETWORK: networkSchema,
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  CHAIN_ID: z.coerce.number().int().positive(),
  CHAIN_NAME: configuredString,
  RPC_URL: configuredUrl,
  RPC_FALLBACK_URL: optionalUrl,
  EXPLORER_URL: configuredUrl,
  QUOTE_TOKEN_ADDRESS: optionalAddress,
  DATABASE_URL: optionalUrl,
});

function validateCommon(
  value: Pick<z.infer<typeof commonSchema>, 'APP_NETWORK' | 'CHAIN_ID'> & {
    RPC_URL?: string | undefined;
    RPC_FALLBACK_URL?: string | undefined;
  },
  context: z.RefinementCtx
) {
  if (!(ALLOWED_CHAIN_IDS[value.APP_NETWORK] as readonly number[]).includes(value.CHAIN_ID)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['CHAIN_ID'],
      message: 'chain ID is not supported for this APP_NETWORK',
    });
  }
  if (value.RPC_FALLBACK_URL && value.RPC_FALLBACK_URL === value.RPC_URL) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['RPC_FALLBACK_URL'],
      message: 'fallback RPC must differ from primary RPC',
    });
  }
}

const databaseUrl = configuredUrl.refine(value => {
  const parsed = new URL(value);
  return (
    ['postgres:', 'postgresql:'].includes(parsed.protocol) &&
    (parsed.port === '' || parsed.port === '5432')
  );
}, 'DATABASE_URL must be a PostgreSQL session-pooler URL on port 5432');

const publicOrigin = configuredUrl.refine(value => {
  const parsed = new URL(value);
  return parsed.pathname === '/' && !parsed.search && !parsed.hash;
}, 'WEB_BASE_URL must be an origin without path, query, or hash');

const apiSchema = commonSchema
  .extend({
    DATABASE_URL: databaseUrl,
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    WEB_BASE_URL: publicOrigin,
    X_CLIENT_ID: z.preprocess(emptyToUndefined, configuredString.optional()),
    X_CLIENT_SECRET: z.preprocess(emptyToUndefined, configuredString.optional()),
    X_APP_BEARER_TOKEN: z.preprocess(emptyToUndefined, configuredString.optional()),
    TELEGRAM_BOT_TOKEN: z.preprocess(emptyToUndefined, configuredString.optional()),
    // Optional second chain served by the same API process under /plasma/v1/*.
    PLASMA_RPC_URL: optionalUrl,
    PLASMA_RPC_FALLBACK_URL: optionalUrl,
    // Plasma launch stack; all four must be set together. The identity signer key is shared with the home chain.
    PLASMA_LAUNCHPAD_FACTORY_ADDRESS: optionalAddress,
    PLASMA_LAUNCH_FACTORY_ADDRESS: optionalAddress,
    PLASMA_LAUNCH_IDENTITY_VERIFIER_ADDRESS: optionalAddress,
    PLASMA_GRADUATOR_ADDRESS: optionalAddress,
    LAUNCHPAD_FACTORY_ADDRESS: optionalAddress,
    LAUNCH_FACTORY_ADDRESS: optionalAddress,
    LAUNCH_IDENTITY_VERIFIER_ADDRESS: optionalAddress,
    GRADUATOR_ADDRESS: optionalAddress,
    LAUNCHPAD_REVENUE_VAULT_FACTORY_ADDRESS: optionalAddress,
    FEM_BUYBACK_BURNER_ADDRESS: optionalAddress,
    PREDICTION_MARKET_FACTORY_ADDRESS: optionalAddress,
    PREDICTION_POSITION_MANAGER_ADDRESS: optionalAddress,
    PREDICTION_MARKET_FACTORY_DEPLOYMENT_BLOCK: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().nonnegative().optional()
    ),
    LAUNCH_IDENTITY_SIGNER_PRIVATE_KEY: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .regex(/^0x[a-fA-F0-9]{64}$/)
        .optional()
    ),
  })
  .superRefine((value, context) => {
    validateCommon(value, context);
    if (Boolean(value.X_CLIENT_ID) !== Boolean(value.X_CLIENT_SECRET)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['X_CLIENT_SECRET'],
        message: 'X client ID and secret must be configured together',
      });
    }
    const plasmaLaunchAddresses = [
      value.PLASMA_LAUNCHPAD_FACTORY_ADDRESS,
      value.PLASMA_LAUNCH_FACTORY_ADDRESS,
      value.PLASMA_LAUNCH_IDENTITY_VERIFIER_ADDRESS,
      value.PLASMA_GRADUATOR_ADDRESS,
    ].filter(Boolean).length;
    if (plasmaLaunchAddresses !== 0 && plasmaLaunchAddresses !== 4) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['PLASMA_LAUNCH_FACTORY_ADDRESS'],
        message: 'all Plasma Launch contract addresses must be configured together',
      });
    }
    if (plasmaLaunchAddresses === 4 && !value.LAUNCH_IDENTITY_SIGNER_PRIVATE_KEY) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LAUNCH_IDENTITY_SIGNER_PRIVATE_KEY'],
        message: 'Launch identity signer private key is required when Plasma Launch contracts are enabled',
      });
    }
    const launchAddresses = [
      value.LAUNCHPAD_FACTORY_ADDRESS,
      value.LAUNCH_FACTORY_ADDRESS,
      value.LAUNCH_IDENTITY_VERIFIER_ADDRESS,
      value.GRADUATOR_ADDRESS,
    ];
    const configuredLaunchAddresses = launchAddresses.filter(Boolean).length;
    if (configuredLaunchAddresses !== 0 && configuredLaunchAddresses !== launchAddresses.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LAUNCH_FACTORY_ADDRESS'],
        message: 'all Launch contract addresses must be configured together',
      });
    }
    if (
      configuredLaunchAddresses === launchAddresses.length &&
      !value.LAUNCH_IDENTITY_SIGNER_PRIVATE_KEY
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LAUNCH_IDENTITY_SIGNER_PRIVATE_KEY'],
        message: 'Launch identity signer private key is required when Launch contracts are enabled',
      });
    }
    if (value.NODE_ENV === 'production' && new URL(value.WEB_BASE_URL).protocol !== 'https:') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['WEB_BASE_URL'],
        message: 'production web origin must use HTTPS',
      });
    }
  });

const webSchema = z
  .object({
    APP_NETWORK: networkSchema,
    NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
    API_BASE_URL: configuredUrl,
    WEB_BASE_URL: publicOrigin,
    HERO_CA_ADDRESS: optionalAddress,
    WALLETCONNECT_PROJECTID: z.preprocess(emptyToUndefined, configuredString.optional()),
    // Shows the Plasma option in the chain switcher; set only once the API serves /plasma/v1/*.
    PLASMA_ENABLED: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).optional()),
  })
  .superRefine((value, context) => {
    if (value.NODE_ENV === 'production' && new URL(value.WEB_BASE_URL).protocol !== 'https:') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['WEB_BASE_URL'],
        message: 'production web origin must use HTTPS',
      });
    }
  });

const indexerSchema = commonSchema
  .omit({ RPC_URL: true, RPC_FALLBACK_URL: true })
  .extend({
    DATABASE_URL: databaseUrl,
    RPC_INDEXER: configuredUrl,
    FUNDING_HISTORY_RPC_URL: optionalUrl,
    INDEXER_CONFIRMATIONS: z.coerce.number().int().min(1).max(1_024),
    INDEXER_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000),
    INDEXER_BATCH_SIZE: z.coerce.number().int().min(1).max(10_000),
    LAUNCHPAD_FACTORY_ADDRESS: optionalAddress,
    LAUNCHPAD_REGISTRY_ADDRESS: optionalAddress,
    LAUNCH_FACTORY_ADDRESS: optionalAddress,
    GRADUATOR_ADDRESS: optionalAddress,
    LAUNCHPAD_REVENUE_VAULT_FACTORY_ADDRESS: optionalAddress,
    FEM_BUYBACK_BURNER_ADDRESS: optionalAddress,
    PREDICTION_POSITION_MANAGER_ADDRESS: optionalAddress,
    PREDICTION_POSITION_MANAGER_DEPLOYMENT_BLOCK: z.preprocess(emptyToUndefined, z.coerce.number().int().nonnegative().optional()),
  })
  .superRefine((value, context) => {
    validateCommon(value, context);
    const addresses = [
      value.LAUNCHPAD_FACTORY_ADDRESS,
      value.LAUNCHPAD_REGISTRY_ADDRESS,
      value.LAUNCH_FACTORY_ADDRESS,
      value.GRADUATOR_ADDRESS,
    ];
    const configured = addresses.filter(Boolean).length;
    if (configured !== 0 && configured !== addresses.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['LAUNCH_FACTORY_ADDRESS'],
        message: 'all Launch indexer addresses must be configured together',
      });
    }
  });

const telegramBotSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4_010),
  WEB_BASE_URL: publicOrigin,
  API_BASE_URL: configuredUrl,
  CHAIN_ID: z.coerce.number().int().positive(),
  DATABASE_URL: databaseUrl,
  EXPLORER_URL: z.preprocess(emptyToUndefined, configuredUrl.optional()),
  TELEGRAM_BOT_TOKEN: configuredString,
  TELEGRAM_WEBHOOK_SECRET: configuredString,
  // Adds the Plasma option to /pools; set only once the API serves /plasma/v1/*.
  PLASMA_ENABLED: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).optional()),
});

function findWorkspaceRoot(start: string): string {
  let current = resolve(start);
  for (;;) {
    if (existsSync(resolve(current, 'pnpm-workspace.yaml'))) return current;
    const parent = dirname(current);
    if (parent === current) {
      throw new Error('Unable to locate pnpm workspace root');
    }
    current = parent;
  }
}

function loadNetworkFile(): z.infer<typeof networkSchema> {
  const network = networkSchema.parse(process.env.APP_NETWORK);
  const workspaceRoot = findWorkspaceRoot(process.cwd());
  const envPath = resolve(workspaceRoot, `.env.${network}`);
  if (!existsSync(envPath)) return network;
  const loaded = loadDotenv({ path: envPath, override: false });
  if (loaded.error) throw loaded.error;
  if (loaded.parsed?.APP_NETWORK && loaded.parsed.APP_NETWORK !== network) {
    throw new Error(`Selected APP_NETWORK does not match .env.${network}`);
  }
  return network;
}

export function loadApiEnvironment() {
  const network = loadNetworkFile();
  return apiSchema.parse({ ...process.env, APP_NETWORK: network });
}

export function loadIndexerEnvironment() {
  const network = loadNetworkFile();
  return indexerSchema.parse({ ...process.env, APP_NETWORK: network });
}

export function loadWebEnvironment() {
  const network = loadNetworkFile();
  return webSchema.parse({ ...process.env, APP_NETWORK: network });
}

export function loadTelegramBotEnvironment() {
  loadNetworkFile();
  return telegramBotSchema.parse(process.env);
}

export type ApiEnvironment = ReturnType<typeof loadApiEnvironment>;
export type IndexerEnvironment = ReturnType<typeof loadIndexerEnvironment>;
export type WebEnvironment = ReturnType<typeof loadWebEnvironment>;
export type TelegramBotEnvironment = ReturnType<typeof loadTelegramBotEnvironment>;
