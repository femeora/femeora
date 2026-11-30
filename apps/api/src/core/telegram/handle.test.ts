import { describe, expect, it } from 'vitest';

import { pickTelegramHandle } from './handle.js';

describe('pickTelegramHandle', () => {
  it('uses the Telegram username when free', async () => {
    expect(await pickTelegramHandle('alice_dev', async () => false)).toBe('alice_dev');
  });

  it('suffixes when the username is taken', async () => {
    expect(await pickTelegramHandle('alice_dev', async h => h === 'alice_dev')).toBe('alice_dev_tg');
  });

  it('never exposes a numeric id and falls back to a random token', async () => {
    expect(await pickTelegramHandle(null, async () => false)).toMatch(/^tg_[0-9a-f]{8}$/);
    expect(await pickTelegramHandle('a b', async () => false)).toMatch(/^tg_[0-9a-f]{8}$/);
  });
});
