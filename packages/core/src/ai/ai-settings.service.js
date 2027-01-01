import { prisma } from '@lazity/db';
import { encrypt, decrypt } from '../security/crypto.js';
import { ValidationError } from '../errors.js';
import { getAiProvider } from './providers/index.js';

/** Save (or replace) the user's own AI key after verifying it works. */
export async function setAiKey(userId, { provider, apiKey, model }) {
  const p = getAiProvider(provider);
  apiKey = apiKey?.trim();
  if (!apiKey) throw new ValidationError('API key is required.');

  try {
    await p.verifyKey(apiKey);
  } catch (err) {
    throw new ValidationError(`${p.label} rejected that key: ${err.status ?? ''} ${err.message}`.trim());
  }

  const data = { provider: p.name, model: model || p.defaultModel, encryptedKey: encrypt(apiKey), keyLast4: apiKey.slice(-4) };
  await prisma.aiCredential.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  return getAiSettings(userId);
}

export async function setAiModel(userId, model) {
  if (!model) throw new ValidationError('Model is required.');
  await prisma.aiCredential.update({ where: { userId }, data: { model } }).catch(() => {
    throw new ValidationError('Set your AI key first with /setai.');
  });
  return getAiSettings(userId);
}

/** Safe to show anywhere — never includes the key. */
export async function getAiSettings(userId) {
  const c = await prisma.aiCredential.findUnique({ where: { userId } });
  return c ? { provider: c.provider, label: getAiProvider(c.provider).label, model: c.model, keyHint: `••••${c.keyLast4}` } : null;
}

export async function removeAiKey(userId) {
  await prisma.aiCredential.deleteMany({ where: { userId } });
}

/** Internal: provider + decrypted key for an AI call. */
export async function resolveAi(userId) {
  const c = await prisma.aiCredential.findUnique({ where: { userId } });
  if (!c) throw new ValidationError('No AI key set. Add yours with /setai <openai|claude|gemini> <apiKey> [model].');
  return { provider: getAiProvider(c.provider), apiKey: decrypt(c.encryptedKey), model: c.model };
}
