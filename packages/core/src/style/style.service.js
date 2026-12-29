import { prisma } from '@lazity/db';
import { ValidationError } from '../errors.js';

const TEXT_FIELDS = ['tone', 'language', 'emojiUsage', 'hashtagPreference', 'captionLength'];
const LIST_FIELDS = ['avoidWords', 'examples'];
export const STYLE_FIELDS = [...TEXT_FIELDS, ...LIST_FIELDS, 'platformInstructions'];

export async function getStyle(userId) {
  return prisma.userPreference.upsert({ where: { userId }, update: {}, create: { userId } });
}

/** Patch any subset of style fields. Lists accept arrays or comma-separated strings. */
export async function updateStyle(userId, patch) {
  const data = {};
  for (const [key, value] of Object.entries(patch)) {
    if (TEXT_FIELDS.includes(key)) data[key] = String(value).trim();
    else if (LIST_FIELDS.includes(key)) {
      data[key] = Array.isArray(value) ? value : String(value).split(key === 'examples' ? '\n---\n' : ',').map((s) => s.trim()).filter(Boolean);
    } else if (key === 'platformInstructions') {
      if (typeof value !== 'object' || value === null) throw new ValidationError('platformInstructions must be an object');
      data[key] = value;
    } else throw new ValidationError(`Unknown style field: ${key}. Valid: ${STYLE_FIELDS.join(', ')}`);
  }
  await getStyle(userId);
  return prisma.userPreference.update({ where: { userId }, data });
}

/** Turn the stored preferences into the system-prompt section the AI follows. */
export function describeStyle(style) {
  const lines = [
    `Tone: ${style.tone}`,
    `Language: ${style.language}`,
    `Emoji usage: ${style.emojiUsage}`,
    `Hashtags: ${style.hashtagPreference}`,
    `Caption length: ${style.captionLength}`,
  ];
  if (style.avoidWords?.length) lines.push(`Never use these words/expressions: ${style.avoidWords.join(', ')}`);
  const pi = style.platformInstructions ?? {};
  for (const [platform, instruction] of Object.entries(pi)) lines.push(`Extra instruction for ${platform}: ${instruction}`);
  if (style.examples?.length) {
    lines.push('Examples of the user\'s own writing (match this voice):');
    style.examples.forEach((ex, i) => lines.push(`Example ${i + 1}:\n${ex}`));
  }
  return lines.join('\n');
}
