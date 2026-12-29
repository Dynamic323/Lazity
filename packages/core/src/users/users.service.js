import { prisma } from '@lazity/db';

/** Telegram entry point. Web/desktop will add findOrCreateByEmail etc. next to this. */
export async function findOrCreateByTelegram({ telegramId, name }) {
  return prisma.user.upsert({
    where: { telegramId: String(telegramId) },
    update: {},
    create: { telegramId: String(telegramId), name, preferences: { create: {} } },
  });
}

export async function getUser(userId) {
  return prisma.user.findUnique({ where: { id: userId } });
}
