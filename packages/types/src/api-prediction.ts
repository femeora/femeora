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
});
export type ApiPredictionMarket = z.infer<typeof ApiPredictionMarketSchema>;

export const ApiPredictionMarketListSchema = z.object({ data: z.array(ApiPredictionMarketSchema) });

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
  approvals: z.array(ApiPreparedTransactionSchema).max(2),
  trade: ApiPreparedTransactionSchema,
  expiresAt: z.string().datetime(),
});

export const ApiPredictionActionPreparationSchema = z.object({
  action: z.enum(['addLiquidity', 'removeLiquidity', 'redeem', 'propose', 'revise', 'dispute', 'finalize']),
  approvals: z.array(ApiPreparedTransactionSchema).max(2).default([]),
  transaction: ApiPreparedTransactionSchema,
  expiresAt: z.string().datetime(),
});

export type ApiPredictionMarketList = z.infer<typeof ApiPredictionMarketListSchema>;
export type ApiPredictionMarketPreparation = z.infer<typeof ApiPredictionMarketPreparationSchema>;
export type ApiPredictionTradePreparation = z.infer<typeof ApiPredictionTradePreparationSchema>;
export type ApiPredictionActionPreparation = z.infer<typeof ApiPredictionActionPreparationSchema>;
