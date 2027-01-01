import { logger } from '@lazity/config';
import { createRedisConnection } from './index.js';

export const WHATSAPP_NOTIFY_CHANNEL = 'lazity:notify:whatsapp';

let pub;

/**
 * Publish a WhatsApp notification event to Redis.
 * `apps/worker` calls this so it never opens a competing Baileys socket.
 * @param {{ phone?: string|null, lid?: string|null, text: string }} payload
 */
export async function publishWhatsAppNotification(payload) {
  pub ??= createRedisConnection();
  await pub.publish(WHATSAPP_NOTIFY_CHANNEL, JSON.stringify(payload));
}

/**
 * Subscribe to WhatsApp notifications (called once by `apps/whatsapp`).
 * Returns an unsubscribe/close function.
 */
export async function subscribeWhatsAppNotifications(onMessage) {
  const sub = createRedisConnection();
  await sub.subscribe(WHATSAPP_NOTIFY_CHANNEL);
  sub.on('message', async (_channel, raw) => {
    try {
      await onMessage(JSON.parse(raw));
    } catch (err) {
      logger.warn({ err: err.message }, 'failed to deliver whatsapp notification');
    }
  });
  return async () => {
    await sub.unsubscribe(WHATSAPP_NOTIFY_CHANNEL).catch(() => {});
    await sub.quit().catch(() => {});
  };
}

export async function closeNotificationPublisher() {
  if (pub) await pub.quit().catch(() => {});
  pub = undefined;
}
