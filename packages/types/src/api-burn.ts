import { z } from 'zod';

import { ApiPreparedTransactionSchema } from './api-pools.js';

const RawAmount = z.string().regex(/^\d+$/);

export const ApiFemBurnExecutionSchema = z.object({
  transactionHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  tokenIn: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  tokenSymbol: z.string(),
  tokenDecimals: z.number().int().min(0).max(36),
  amountInRaw: RawAmount,
  femOutRaw: RawAmount,
  executor: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  tipRaw: RawAmount,
  timestamp: z.string().datetime(),
});

export const ApiFemBurnPendingSchema = z.object({
  token: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  symbol: z.string(),
  decimals: z.number().int().min(0).max(36),
  amountRaw: RawAmount,
  maximumExecutionRaw: RawAmount,
  nextEligibleAt: z.string().datetime().nullable(),
});

export const ApiFemBurnSchema = z.object({
  status: z.enum(['active', 'not_configured']),
  fem: z.object({
    address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
    symbol: z.literal('FEM'),
    decimals: z.number().int().min(0).max(36),
  }),
  burned: z.object({
    allTimeRaw: RawAmount,
    sevenDaysRaw: RawAmount,
    twentyFourHoursRaw: RawAmount,
  }),
  burnHistory: z.array(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    amountRaw: RawAmount,
    cumulativeRaw: RawAmount,
  })),
  pending: z.array(ApiFemBurnPendingSchema),
  executions: z.array(ApiFemBurnExecutionSchema),
});

export type ApiFemBurn = z.infer<typeof ApiFemBurnSchema>;

export const ApiFemBurnPreparationSchema = z.object({
  transaction: ApiPreparedTransactionSchema,
  token: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  amountInRaw: RawAmount,
  guardedOnChain: z.literal(true),
});
export type ApiFemBurnPreparation = z.infer<typeof ApiFemBurnPreparationSchema>;
