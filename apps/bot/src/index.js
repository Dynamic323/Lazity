import { Telegraf, session } from 'telegraf';
import { config, logger, requireConfig } from '@lazity/config';
import { ValidationError, NotFoundError, queue } from '@lazity/core';
import { authMiddleware, userMiddleware } from './middleware.js';
import { registerCommands } from './handlers/commands.js';
import { registerContentHandlers } from './handlers/content.js';

const bot = new Telegraf(requireConfig('TELEGRAM_BOT_TOKEN'), { handlerTimeout: 300_000 });

bot.use(session({ defaultSession: () => ({ selected: {}, pending: null }) }));
bot.use(authMiddleware);
bot.use(userMiddleware);

registerCommands(bot);
registerContentHandlers(bot);

bot.catch(async (err, ctx) => {
  const userFacing = err instanceof ValidationError || err instanceof NotFoundError;
  if (!userFacing) logger.error({ err }, 'bot handler error');
  await ctx.reply(userFacing ? `⚠️ ${err.message}` : '💥 Something went wrong. Check the logs.').catch(() => {});
});

await bot.telegram.setMyCommands([
  { command: 'start', description: 'Intro & help' },
  { command: 'setai', description: 'Set your AI provider + API key' },
  { command: 'ai', description: 'Show your AI settings' },
  { command: 'status', description: 'Recent posts & per-platform status' },
  { command: 'style', description: 'Show your writing style' },
  { command: 'setstyle', description: 'Edit a style field' },
  { command: 'accounts', description: 'List connected accounts' },
  { command: 'addaccount', description: 'Connect a Buffer/Zernio account' },
  { command: 'cancel', description: 'Cancel what you are doing' },
]);

bot.launch(() => logger.info(`🤖 Lazity bot running (${config.NODE_ENV})`));

const shutdown = async (signal) => {
  logger.info(`${signal} received, stopping bot`);
  bot.stop(signal);
  await queue.closeQueue();
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
