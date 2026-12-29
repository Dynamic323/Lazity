import { config, logger } from '@lazity/config';
import { users } from '@lazity/core';

/** Personal-use lock: only whitelisted Telegram IDs may talk to the bot. */
export async function authMiddleware(ctx, next) {
  const id = String(ctx.from?.id ?? '');
  const allowed = config.TELEGRAM_ALLOWED_USER_IDS;
  if (allowed.length && !allowed.includes(id)) {
    logger.warn({ id }, 'unauthorized telegram user');
    if (ctx.chat?.type === 'private') await ctx.reply(`⛔ Not authorized. Your Telegram ID is ${id}.`);
    return;
  }
  return next();
}

/** Map the Telegram user to a Lazity user (created on first contact). */
export async function userMiddleware(ctx, next) {
  if (!ctx.from) return;
  ctx.state.user = await users.findOrCreateByTelegram({
    telegramId: ctx.from.id,
    name: [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' '),
  });
  return next();
}
