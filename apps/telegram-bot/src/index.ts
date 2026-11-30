import { loadTelegramBotEnvironment } from '@fomeora/env';

import { startTelegramBotServer } from './server.js';

export { createFemeoraBot } from './bot.js';
export { TelegramInitDataError, verifyTelegramInitData } from './security/telegram-init-data.js';

if (process.env.NODE_ENV !== 'test') {
  const environment = loadTelegramBotEnvironment();
  startTelegramBotServer(environment);
}
