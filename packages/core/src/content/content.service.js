import { prisma } from '@lazity/db';
import { PLATFORMS, STATUS } from '../constants.js';
import { ValidationError, NotFoundError } from '../errors.js';
import { validateMedia, storeMedia, withUrls } from '../media/media.service.js';
import { generateCaptions as aiGenerateCaptions } from '../ai/captions.generator.js';
import { resolveAi } from '../ai/ai-settings.service.js';
import { getStyle } from '../style/style.service.js';

const fullContent = { media: true, captions: { orderBy: { platform: 'asc' } }, jobs: { orderBy: { platform: 'asc' } } };

/**
 * Create a piece of content from an idea and/or media.
 * @param {{ userId: string, idea?: string, context?: string, source?: string,
 *           media?: { type: 'IMAGE'|'VIDEO', mimeType?: string, sizeBytes?: number, data: Buffer }[] }} input
 */
export async function createContent({ userId, idea, context, source = 'telegram', media = [] }) {
  if (!idea?.trim() && !media.length) throw new ValidationError('Send an idea, an image or a video.');
  media.forEach(validateMedia);
  await resolveAi(userId); // fail fast before uploading if no AI key is set

  const stored = [];
  for (const m of media) {
    const s = await storeMedia(m.data, { type: m.type, mimeType: m.mimeType });
    stored.push({ type: m.type, mimeType: m.mimeType, ...s });
  }

  return prisma.content.create({
    data: { userId, idea: idea?.trim() || null, context, source, status: STATUS.DRAFT, media: { create: stored } },
    include: fullContent,
  });
}

export async function getContent({ userId, contentId }) {
  const content = await prisma.content.findFirst({ where: { id: contentId, userId }, include: fullContent });
  if (!content) throw new NotFoundError('Content');
  return content;
}

export async function listRecentContent({ userId, limit = 5 }) {
  return prisma.content.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: limit, include: fullContent });
}

/** (Re)generate captions with AI. Edited captions are overwritten only when regenerating. */
export async function generateCaptions({ userId, contentId, platforms = PLATFORMS, feedback }) {
  const content = await getContent({ userId, contentId });
  const style = await getStyle(userId);
  const ai = await resolveAi(userId);

  const captions = await aiGenerateCaptions({
    ai,
    idea: content.idea,
    context: content.context,
    media: await withUrls(content.media),
    platforms,
    style,
    feedback,
  });

  await prisma.$transaction(
    Object.entries(captions).map(([platform, text]) =>
      prisma.caption.upsert({
        where: { contentId_platform: { contentId, platform } },
        create: { contentId, platform, text },
        update: { text, edited: false },
      }),
    ),
  );
  await prisma.content.update({ where: { id: contentId }, data: { status: STATUS.AWAITING_APPROVAL } });
  return getContent({ userId, contentId });
}

export async function updateCaption({ userId, contentId, platform, text }) {
  if (!text?.trim()) throw new ValidationError('Caption cannot be empty.');
  await getContent({ userId, contentId }); // ownership check
  return prisma.caption.upsert({
    where: { contentId_platform: { contentId, platform } },
    create: { contentId, platform, text: text.trim(), edited: true },
    update: { text: text.trim(), edited: true },
  });
}
