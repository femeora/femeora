import { z } from 'zod';

/** Alert kinds the Telegram notifier can deliver today. Others from the brief join as their event sources are indexed. */
export const TELEGRAM_ALERT_KINDS = ['out_of_range', 'back_in_range', 'tailed_callout_update', 'position_receipt', 'followed_callout'] as const;
export type TelegramAlertKind = (typeof TELEGRAM_ALERT_KINDS)[number];

/** Brief section 7: everything is off except out of range and tailed callout updates. */
export const TELEGRAM_ALERT_DEFAULTS: Record<TelegramAlertKind, boolean> = {
  out_of_range: true,
  back_in_range: false,
  tailed_callout_update: true,
  position_receipt: true,
  followed_callout: false,
};

export const TELEGRAM_ALERT_LABELS: Record<TelegramAlertKind, string> = {
  out_of_range: 'Position out of range',
  back_in_range: 'Position back in range',
  tailed_callout_update: 'Tailed callout updates',
  position_receipt: 'Receipt when a position is confirmed',
  followed_callout: 'New callouts from people you follow',
};

export const TelegramAlertKindSchema = z.enum(TELEGRAM_ALERT_KINDS);
export const ApiTelegramAlertsSchema = z.object({
  data: z.array(z.object({ kind: TelegramAlertKindSchema, enabled: z.boolean() })),
});
export type ApiTelegramAlerts = z.infer<typeof ApiTelegramAlertsSchema>;
export const TelegramAlertUpdateSchema = z.object({ kind: TelegramAlertKindSchema, enabled: z.boolean() });

export function resolveAlertPreferences(stored: readonly { kind: string; enabled: boolean }[]) {
  const byKind = new Map(stored.map(item => [item.kind, item.enabled]));
  return TELEGRAM_ALERT_KINDS.map(kind => ({ kind, enabled: byKind.get(kind) ?? TELEGRAM_ALERT_DEFAULTS[kind] }));
}
