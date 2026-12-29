import { randomUUID } from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config, logger, requireConfig } from '@lazity/config';
import { ValidationError, AppError } from '../errors.js';
import { extractVideoFrame } from './video.js';

const MB = 1024 * 1024;
const SIGNED_URL_TTL = 7 * 24 * 3600; // S3/B2 max: 7 days

export const MEDIA_LIMITS = {
  IMAGE: { maxBytes: 10 * MB, mimeTypes: ['image/jpeg', 'image/png', 'image/webp'] },
  VIDEO: { maxBytes: 200 * MB, mimeTypes: ['video/mp4', 'video/quicktime'] },
};

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/quicktime': 'mov' };

export function validateMedia({ type, mimeType, sizeBytes }) {
  const rules = MEDIA_LIMITS[type];
  if (!rules) throw new ValidationError(`Unsupported media type: ${type}`);
  if (mimeType && !rules.mimeTypes.includes(mimeType)) {
    throw new ValidationError(`Unsupported ${type.toLowerCase()} format (${mimeType}). Allowed: ${rules.mimeTypes.join(', ')}`);
  }
  if (sizeBytes && sizeBytes > rules.maxBytes) {
    throw new ValidationError(`File too large (${(sizeBytes / MB).toFixed(1)} MB). Max ${rules.maxBytes / MB} MB.`);
  }
}

// ---------- Backblaze B2 (S3-compatible API) ----------
let s3;
function client() {
  s3 ??= new S3Client({
    endpoint: requireConfig('B2_ENDPOINT'), // e.g. https://s3.eu-central-003.backblazeb2.com
    region: requireConfig('B2_REGION'), // e.g. eu-central-003
    credentials: { accessKeyId: requireConfig('B2_KEY_ID'), secretAccessKey: requireConfig('B2_APPLICATION_KEY') },
  });
  return s3;
}

async function putObject(key, body, contentType) {
  try {
    await client().send(new PutObjectCommand({ Bucket: requireConfig('B2_BUCKET'), Key: key, Body: body, ContentType: contentType }));
  } catch (cause) {
    throw new AppError(`Media upload failed: ${cause.message}`, { code: 'MEDIA_UPLOAD_FAILED', cause });
  }
}

/**
 * Public URL for a stored object. Public bucket → stable URL via B2_PUBLIC_URL.
 * Private bucket → fresh pre-signed URL (call this right before you need it, never persist it).
 */
export async function getMediaUrl(storageKey) {
  if (!storageKey) return null;
  if (config.B2_PUBLIC_URL) return `${config.B2_PUBLIC_URL.replace(/\/$/, '')}/${storageKey}`;
  return getSignedUrl(client(), new GetObjectCommand({ Bucket: requireConfig('B2_BUCKET'), Key: storageKey }), { expiresIn: SIGNED_URL_TTL });
}

/** Attach fresh `url` / `thumbnailUrl` to Media rows loaded from the DB. */
export async function withUrls(mediaList = []) {
  return Promise.all(mediaList.map(async (m) => ({
    ...m,
    url: await getMediaUrl(m.storageKey),
    thumbnailUrl: await getMediaUrl(m.thumbnailKey),
  })));
}

/**
 * Store an uploaded file (Buffer) in B2. For videos, also extract + store a frame for the AI.
 * @returns {{ storageKey: string, thumbnailKey: string|null, sizeBytes: number }}
 */
export async function storeMedia(buffer, { type, mimeType }) {
  if (!Buffer.isBuffer(buffer)) throw new ValidationError('storeMedia expects a Buffer');
  const id = `${new Date().toISOString().slice(0, 7)}/${randomUUID()}`; // e.g. 2026-12/uuid
  const storageKey = `media/${id}.${EXT[mimeType] ?? 'bin'}`;
  await putObject(storageKey, buffer, mimeType);

  let thumbnailKey = type === 'IMAGE' ? storageKey : null;
  if (type === 'VIDEO') {
    try {
      const frame = await extractVideoFrame(buffer);
      thumbnailKey = `thumbs/${id}.jpg`;
      await putObject(thumbnailKey, frame, 'image/jpeg');
    } catch (err) {
      logger.warn({ err: err.message }, 'video frame extraction failed — AI will caption from text only');
    }
  }
  return { storageKey, thumbnailKey, sizeBytes: buffer.length };
}
