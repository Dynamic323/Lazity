import { logger } from '@lazity/config';
import { notifications, queue } from '@lazity/core';
import { WhatsAppClient } from './whatsappClient.js';
import { startPairingServer } from './pairingServer.js';
import { handleLazityMessage } from './handlers/lazity.js';

const wa = new WhatsAppClient({ onMessage: handleLazityMessage });
const pairingServer = startPairingServer(wa);

// Subscribe to background publish results from `apps/worker` so notifications
// go out over this single live WhatsApp socket (never opens a second socket).
const unsubscribeNotify = await notifications.subscribeWhatsAppNotifications(async (payload) => {
  await wa.sendNotification(payload);
});

await wa.boot();

const shutdown = async (signal) => {
  logger.info(`${signal} received, stopping WhatsApp connector`);
  await unsubscribeNotify();
  await pairingServer.close();
  await wa.shutdown();
  await queue.closeQueue();
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
