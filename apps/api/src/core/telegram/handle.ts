import { randomBytes } from 'node:crypto';

/** Telegram usernames are 5-32 characters: letters, digits and underscores, starting with a letter. */
const TELEGRAM_USERNAME = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

/**
 * Picks a public Femeora handle for a new Telegram-created user. The numeric Telegram id is never
 * used: prefer the Telegram username, fall back to `<username>_tg` when it is taken (handles share
 * a namespace with X handles), and to a random `tg_` token when there is no usable username.
 */
export async function pickTelegramHandle(
  username: string | null,
  isTaken: (handle: string) => Promise<boolean>,
): Promise<string> {
  if (username && TELEGRAM_USERNAME.test(username)) {
    for (const candidate of [username, `${username}_tg`]) {
      if (!(await isTaken(candidate))) return candidate;
    }
  }
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `tg_${randomBytes(4).toString('hex')}`;
    if (!(await isTaken(candidate))) return candidate;
  }
  return `tg_${randomBytes(8).toString('hex')}`;
}
