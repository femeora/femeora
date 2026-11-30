import { z } from 'zod';

import { ApiPreparedTransactionSchema } from './api-pools.js';

const AddressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const DecimalStringSchema = z.string().regex(/^\d+(?:\.\d+)?$/);
const IntegerStringSchema = z.string().regex(/^\d+$/);

export const ApiPredictionMarketStateSchema = z.enum(['trading', 'closed', 'resolved']);

export const ApiPredictionMarketSchema = z.object({
  id: IntegerStringSchema,
  question: z.string().min(1),
  questionHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  metadataHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  symbol: z.string().min(2).max(24).nullable(),
  logoUrl: z.string().url().nullable(),
  resolutionSource: z.string().url().nullable(),
  vault: AddressSchema,
  pool: AddressSchema,
  router: AddressSchema,
  yesToken: AddressSchema,
  noToken: AddressSchema,
  state: ApiPredictionMarketStateSchema,
  activeBin: z.number().int().positive(),
  probabilityBps: z.number().int().min(1).max(9_999),
  tickX18: IntegerStringSchema,
  collateralCapRaw: IntegerStringSchema,
  collateralLockedRaw: IntegerStringSchema,
  tradingCloseTime: z.string().datetime(),
  resolutionDeadline: z.string().datetime(),
  createdAt: z.string().datetime(),
  resolution: z.object({
    payoutYesX18: IntegerStringSchema,
    payoutNoX18: IntegerStringSchema,
    challengeEndsAt: z.string().datetime(),
    disputeCount: z.number().int().nonnegative(),
    revised: z.boolean(),
    finalized: z.boolean(),
    evidenceHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  }).nullable(),
});
export type ApiPredictionMarket = z.infer<typeof ApiPredictionMarketSchema>;

export const ApiPredictionMarketListSchema = z.object({ data: z.array(ApiPredictionMarketSchema) });

export const ApiPredictionPositionSchema = z.object({
  id: z.string().regex(/^\d+$/),
  marketId: z.string().regex(/^\d+$/),
  owner: AddressSchema,
  pool: AddressSchema,
  lowerBin: z.number().int().positive(),
  upperBin: z.number().int().positive(),
  referrer: AddressSchema.nullable(),
  sourcePositionId: z.string().regex(/^\d+$/).nullable(),
  open: z.boolean(),
  createdAt: z.string().datetime(),
  transactionHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
});
export const ApiPredictionPositionListSchema = z.object({ data: z.array(ApiPredictionPositionSchema) });
export type ApiPredictionPosition = z.infer<typeof ApiPredictionPositionSchema>;

export const ApiPredictionCalloutSchema = z.object({
  id: z.string().uuid(),
  marketId: z.string().regex(/^\d+$/),
  question: z.string(),
  positionId: z.string().regex(/^\d+$/),
  pool: AddressSchema,
  caption: z.string().nullable(),
  lowerBin: z.number().int().positive(),
  upperBin: z.number().int().positive(),
  side: z.enum(['YES', 'NO', 'TWO_SIDED']),
  createdAt: z.string().datetime(),
  caller: z.object({ id: z.string().uuid(), handle: z.string(), name: z.string().nullable(), avatarUrl: z.string().nullable() }),
  tails: z.number().int().nonnegative(),
});
export const ApiPredictionCalloutListSchema = z.object({ data: z.array(ApiPredictionCalloutSchema) });
export type ApiPredictionCallout = z.infer<typeof ApiPredictionCalloutSchema>;

export const ApiPredictionCandleSchema = z.object({
  time: z.string().datetime(),
  open: z.number().min(0).max(100),
  high: z.number().min(0).max(100),
  low: z.number().min(0).max(100),
  close: z.number().min(0).max(100),
  volume: DecimalStringSchema,
  trades: z.number().int().nonnegative(),
  synthetic: z.boolean(),
  source: z.enum(['bootstrap', 'trade', 'carry']),
});

export const ApiPredictionDepthLevelSchema = z.object({
  binId: z.number().int().positive(),
  probability: z.number().min(0).max(100),
  yesRaw: IntegerStringSchema,
  collateralRaw: IntegerStringSchema,
  yes: DecimalStringSchema,
  collateral: DecimalStringSchema,
});

export const ApiPredictionCandlesSchema = z.object({ data: z.array(ApiPredictionCandleSchema) });
export const ApiPredictionReferenceCandlesSchema = z.object({
  token: AddressSchema,
  symbol: z.string().min(1),
  metric: z.enum(['price', 'marketCap']),
  sourceUrl: z.string().url(),
  sourceType: z.enum(['CHAINLINK', 'GECKOTERMINAL']),
  stale: z.boolean(),
  data: z.array(z.object({
    time: z.string().datetime(),
    open: DecimalStringSchema,
    high: DecimalStringSchema,
    low: DecimalStringSchema,
    close: DecimalStringSchema,
  })),
});
export const ApiPredictionDepthSchema = z.object({ data: z.array(ApiPredictionDepthLevelSchema) });
export type ApiPredictionCandle = z.infer<typeof ApiPredictionCandleSchema>;
export type ApiPredictionReferenceCandles = z.infer<typeof ApiPredictionReferenceCandlesSchema>;
export type ApiPredictionDepthLevel = z.infer<typeof ApiPredictionDepthLevelSchema>;

export const ApiPredictionAccountSchema = z.object({
  walletAddress: AddressSchema,
  collateralBalance: DecimalStringSchema,
  yesBalance: DecimalStringSchema,
  noBalance: DecimalStringSchema,
  collateralBalanceRaw: IntegerStringSchema,
  yesBalanceRaw: IntegerStringSchema,
  noBalanceRaw: IntegerStringSchema,
});

export const ApiPredictionMarketPreparationSchema = z.object({
  transaction: ApiPreparedTransactionSchema,
  expiresAt: z.string().datetime(),
});

export const ApiPredictionTradeSideSchema = z.enum(['buyYes', 'sellYes', 'buyNo', 'sellNo']);

export const ApiPredictionTradePreparationSchema = z.object({
  market: ApiPredictionMarketSchema,
  side: ApiPredictionTradeSideSchema,
  amount: DecimalStringSchema,
  amountRaw: IntegerStringSchema,
  quote: z.object({
    estimatedOutput: DecimalStringSchema,
    estimatedOutputRaw: IntegerStringSchema,
    minimumOutput: DecimalStringSchema,
    minimumOutputRaw: IntegerStringSchema,
    feeBps: z.number().int().min(0).max(1_000),
    binsConsumed: z.number().int().positive(),
    slippageBps: z.number().int().min(1).max(1_000),
  }),
  approvals: z.array(ApiPreparedTransactionSchema).max(2),
  trade: ApiPreparedTransactionSchema,
  expiresAt: z.string().datetime(),
});

export const ApiPredictionActionPreparationSchema = z.object({
  action: z.enum(['split', 'merge', 'addLiquidity', 'removeLiquidity', 'removeAndRedeem', 'redeem', 'propose', 'revise', 'dispute', 'finalize', 'fallbackInvalid']),
  approvals: z.array(ApiPreparedTransactionSchema).max(2),
  transaction: ApiPreparedTransactionSchema,
  governance: z.object({
    safe: AddressSchema,
    transactionHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
    stage: z.enum(['approve', 'waiting', 'execute']),
    approvals: z.number().int().nonnegative(),
    threshold: z.number().int().positive(),
  }).optional(),
  expiresAt: z.string().datetime(),
});

export type ApiPredictionMarketList = z.infer<typeof ApiPredictionMarketListSchema>;
export type ApiPredictionAccount = z.infer<typeof ApiPredictionAccountSchema>;
export type ApiPredictionMarketPreparation = z.infer<typeof ApiPredictionMarketPreparationSchema>;
export type ApiPredictionTradePreparation = z.infer<typeof ApiPredictionTradePreparationSchema>;
export type ApiPredictionActionPreparation = z.infer<typeof ApiPredictionActionPreparationSchema>;
