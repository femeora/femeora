import { createHmac, timingSafeEqual } from 'node:crypto';

const DEFAULT_MAX_AGE_SECONDS = 60 * 60;
const MAX_FUTURE_SKEW_SECONDS = 30;

export class TelegramInitDataError extends Error {
  constructor(
    public readonly code:
      | 'INIT_DATA_REQUIRED'
      | 'INIT_DATA_HASH_INVALID'
      | 'INIT_DATA_AUTH_DATE_INVALID'
      | 'INIT_DATA_EXPIRED',
  ) {
    super(code);
    this.name = 'TelegramInitDataError';
  }
}

export type TelegramInitData = {
  authDate: Date;
  queryId: string | null;
  user: {
    id: string;
    firstName: string;
    lastName: string | null;
    username: string | null;
    languageCode: string | null;
  } | null;
  raw: ReadonlyMap<string, string>;
};

type TelegramUserPayload = {
  id?: number | string;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
};

function parseTelegramUser(value: string | null): TelegramInitData['user'] {
  if (!value) return null;
  try {
    const user = JSON.parse(value) as TelegramUserPayload;
    if (user.id === undefined || !/^\d+$/.test(String(user.id)) || typeof user.first_name !== 'string') return null;
    return {
      id: String(user.id),
      firstName: user.first_name,
      lastName: typeof user.last_name === 'string' ? user.last_name : null,
      username: typeof user.username === 'string' ? user.username : null,
      languageCode: typeof user.language_code === 'string' ? user.language_code : null,
    };
  } catch {
    return null;
  }
}

export function verifyTelegramInitData(input: {
  initData: string;
  botToken: string;
  now?: Date;
  maxAgeSeconds?: number;
}): TelegramInitData {
  if (!input.initData || !input.botToken) {
    throw new TelegramInitDataError('INIT_DATA_REQUIRED');
  }

  const params = new URLSearchParams(input.initData);
  const suppliedHash = params.get('hash');
  if (!suppliedHash || !/^[a-f\d]{64}$/i.test(suppliedHash)) {
    throw new TelegramInitDataError('INIT_DATA_HASH_INVALID');
  }

  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== 'hash')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(input.botToken).digest();
  const expectedHash = createHmac('sha256', secretKey).update(dataCheckString).digest();
  const suppliedHashBytes = Buffer.from(suppliedHash, 'hex');
  if (suppliedHashBytes.length !== expectedHash.length || !timingSafeEqual(suppliedHashBytes, expectedHash)) {
    throw new TelegramInitDataError('INIT_DATA_HASH_INVALID');
  }

  const authDateSeconds = Number(params.get('auth_date'));
  if (!Number.isSafeInteger(authDateSeconds) || authDateSeconds <= 0) {
    throw new TelegramInitDataError('INIT_DATA_AUTH_DATE_INVALID');
  }

  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1_000);
  const ageSeconds = nowSeconds - authDateSeconds;
  if (ageSeconds < -MAX_FUTURE_SKEW_SECONDS) {
    throw new TelegramInitDataError('INIT_DATA_AUTH_DATE_INVALID');
  }
  if (ageSeconds > (input.maxAgeSeconds ?? DEFAULT_MAX_AGE_SECONDS)) {
    throw new TelegramInitDataError('INIT_DATA_EXPIRED');
  }

  params.delete('hash');
  return {
    authDate: new Date(authDateSeconds * 1_000),
    queryId: params.get('query_id'),
    user: parseTelegramUser(params.get('user')),
    raw: new Map(params.entries()),
  };
}
