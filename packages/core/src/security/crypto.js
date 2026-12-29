import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from '@lazity/config';

const ALGO = 'aes-256-gcm';
const key = () => Buffer.from(config.ENCRYPTION_KEY, 'hex');

/** Encrypt a secret → "iv.tag.ciphertext" (base64 parts). */
export function encrypt(plaintext) {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}

export function decrypt(payload) {
  const [iv, tag, enc] = payload.split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = createDecipheriv(ALGO, key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}
