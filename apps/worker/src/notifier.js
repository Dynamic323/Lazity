import https from 'node:https';
import { Telegram } from 'telegraf';
import { config, logger } from '@lazity/config';
import { PLATFORM_LABELS, notifications } from '@lazity/core';

// Uses the raw Telegram client (no polling) for Telegram notifications, and
// Redis pub/sub for WhatsApp notifications (so `apps/whatsapp` keeps the only live Baileys socket).
const telegram = config.TELEGRAM_BOT_TOKEN
  ? new Telegram(
      config.TELEGRAM_BOT_TOKEN,
      config.NODE_ENV === 'development' ? { agent: new https.Agent({ keepAlive: true, family: 4 }) } : undefined,
    )
  : null;

export async function notifyResult({ outcome, job, error, postUrl }) {
  const user = job?.content?.user;
  if (!user) return;

  const label = PLATFORM_LABELS[job.platform];
  const text = outcome === 'published'
    ? `✅ Published to ${label}${postUrl ? `\n${postUrl}` : ''}`
    : `❌ ${label} failed: ${error}`;

  const tasks = [];
  if (telegram && user.telegramId) {
    tasks.push(
      telegram.sendMessage(user.telegramId, text).catch((err) => logger.warn({ err: err.message }, 'telegram notify failed')),
    );
  }
  if (user.whatsappPhone || user.whatsappLid) {
    tasks.push(
      notifications
        .publishWhatsAppNotification({ phone: user.whatsappPhone, lid: user.whatsappLid, text })
        .catch((err) => logger.warn({ err: err.message }, 'whatsapp notify publish failed')),
    );
  }
  await Promise.all(tasks);
}
