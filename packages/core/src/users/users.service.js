import { prisma } from '@lazity/db';

const digits = (v) => (v ? String(v).replace(/[^0-9]/g, '') || null : null);

/** Telegram entry point. */
export async function findOrCreateByTelegram({ telegramId, name }) {
  return prisma.user.upsert({
    where: { telegramId: String(telegramId) },
    update: {},
    create: { telegramId: String(telegramId), name, preferences: { create: {} } },
  });
}

/**
 * WhatsApp entry point. Handles Baileys v7 where a user may be seen by phone (PN),
 * Linked ID (LID), or both — matching either and backfilling the missing identifier.
 */
export async function findOrCreateByWhatsApp({ phone, lid, name }) {
  const cleanPhone = digits(phone);
  const cleanLid = digits(lid);
  if (!cleanPhone && !cleanLid) throw new Error('WhatsApp phone or lid is required');

  const or = [];
  if (cleanPhone) or.push({ whatsappPhone: cleanPhone });
  if (cleanLid) or.push({ whatsappLid: cleanLid });

  const existing = await prisma.user.findFirst({ where: { OR: or } });
  if (existing) {
    const patch = {};
    if (cleanPhone && !existing.whatsappPhone) patch.whatsappPhone = cleanPhone;
    if (cleanLid && !existing.whatsappLid) patch.whatsappLid = cleanLid;
    if (name && !existing.name) patch.name = name;
    return Object.keys(patch).length
      ? prisma.user.update({ where: { id: existing.id }, data: patch })
      : existing;
  }

  return prisma.user.create({
    data: {
      whatsappPhone: cleanPhone,
      whatsappLid: cleanLid,
      name: name || null,
      preferences: { create: {} },
    },
  });
}

export async function getUser(userId) {
  return prisma.user.findUnique({ where: { id: userId } });
}
