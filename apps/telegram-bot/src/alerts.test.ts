import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveAlertPreferences, TELEGRAM_ALERT_KINDS } from '@fomeora/types';

test('alert defaults: out of range, tailed updates and receipts on, back in range off', () => {
  const defaults = Object.fromEntries(resolveAlertPreferences([]).map(item => [item.kind, item.enabled]));
  assert.deepEqual(defaults, { out_of_range: true, back_in_range: false, tailed_callout_update: true, position_receipt: true, followed_callout: false });
});

test('stored preferences override defaults and unknown kinds are ignored', () => {
  const resolved = resolveAlertPreferences([
    { kind: 'out_of_range', enabled: false },
    { kind: 'back_in_range', enabled: true },
    { kind: 'not_a_real_alert', enabled: true },
  ]);
  assert.equal(resolved.length, TELEGRAM_ALERT_KINDS.length);
  assert.equal(resolved.find(item => item.kind === 'out_of_range')?.enabled, false);
  assert.equal(resolved.find(item => item.kind === 'back_in_range')?.enabled, true);
});
