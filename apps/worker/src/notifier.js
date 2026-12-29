import { Telegram } from 'telegraf';
import { config, logger } from '@lazity/config';
import { PLATFORM_LABELS } from '@lazity/core';

// Uses the raw Telegram client (no polling) just to send status messages.
// When web/desktop exist, add more channels here (email, push, websocket).
const telegram = config.TELEGRAM_BOT_TOKEN ? new Telegram(config.TELEGRAM_BOT_TOKEN) : null;

export async function notifyResult({ outcome, job, error, postUrl }) {
  const chatId = job?.content?.user?.telegramId;
  if (!telegram || !chatId) return;
  const label = PLATFORM_LABELS[job.platform];
  const text = outcome === 'published'
    ? `✅ Published to ${label}${postUrl ? `\n${postUrl}` : ''}`
    : `❌ ${label} failed: ${error}`;
  await telegram.sendMessage(chatId, text).catch((err) => logger.warn({ err: err.message }, 'notify failed'));
}
