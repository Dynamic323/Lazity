import https from 'node:https';
import { Telegraf, session } from 'telegraf';
import { config, logger, requireConfig } from '@lazity/config';
import { AppError, ValidationError, NotFoundError, queue } from '@lazity/core';
import { authMiddleware, userMiddleware } from './middleware.js';
import { registerCommands } from './handlers/commands.js';
import { registerMenuHandlers } from './handlers/menus.js';
import { registerContentHandlers } from './handlers/content.js';

const bot = new Telegraf(requireConfig('TELEGRAM_BOT_TOKEN'), {
  handlerTimeout: 300_000,
  telegram: config.NODE_ENV === 'development'
    ? { agent: new https.Agent({ keepAlive: true, family: 4 }) }
    : undefined,
});

bot.use(session({ defaultSession: () => ({ selected: {}, pending: null }) }));
bot.use(authMiddleware);
bot.use(userMiddleware);

registerCommands(bot);
registerMenuHandlers(bot);
registerContentHandlers(bot);

bot.catch(async (err, ctx) => {
  const userFacing = err instanceof ValidationError || err instanceof NotFoundError || err instanceof AppError;
  if (!(err instanceof ValidationError || err instanceof NotFoundError)) logger.error({ err }, 'bot handler error');
  const msg = userFacing ? `⚠️ ${err.message.slice(0, 350)}` : '💥 Something went wrong. Check the logs.';
  await ctx.reply(msg).catch(() => {});
});

await bot.telegram.setMyCommands([
  { command: 'start', description: 'Open Lazity Studio dashboard' },
  { command: 'menu', description: 'Main menu' },
  { command: 'ai', description: 'AI provider & key settings' },
  { command: 'accounts', description: 'Social accounts & Buffer sync' },
  { command: 'style', description: 'Writing style & tone' },
  { command: 'status', description: 'Recent posts & status' },
]).catch((err) => logger.warn({ err: err.message }, 'setMyCommands failed (continuing)'));

bot.launch(() => logger.info(`🤖 Lazity bot running (${config.NODE_ENV})`));

const shutdown = async (signal) => {
  logger.info(`${signal} received, stopping bot`);
  bot.stop(signal);
  await queue.closeQueue();
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
