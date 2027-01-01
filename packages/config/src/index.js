import dns from 'node:dns';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';
import pino from 'pino';

// Local dev on networks with broken IPv6 can set PREFER_IPV4=true (defaults true in dev, false in prod/Railway
// because Railway private networking *.railway.internal uses IPv6).
const preferIpv4 = process.env.PREFER_IPV4
  ? process.env.PREFER_IPV4 === 'true'
  : process.env.NODE_ENV !== 'production';
if (preferIpv4) {
  dns.setDefaultResultOrder('ipv4first');
  net.setDefaultAutoSelectFamily?.(false);
}

// Load the single root .env no matter which app/package is running.
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
dotenv.config({ path: path.join(rootDir, '.env') });

const optional = z.string().optional().transform((v) => (v ? v : undefined));

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.string().default('info'),

  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  TELEGRAM_BOT_TOKEN: optional,
  // Comma-separated Telegram user IDs allowed to use the bot (personal-use lock).
  TELEGRAM_ALLOWED_USER_IDS: z
    .string()
    .default('')
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),

  // WhatsApp (Baileys)
  // "dedicated" = separate bot WhatsApp number (recommended); "self" = Message Yourself on your own number
  WHATSAPP_MODE: z.enum(['dedicated', 'self']).default('dedicated'),
  // Comma-separated international phone numbers (digits only, e.g. 2348012345678) allowed in dedicated mode
  WHATSAPP_ALLOWED_NUMBERS: z
    .string()
    .default('')
    .transform((s) => s.split(',').map((x) => x.replace(/[^0-9]/g, '')).filter(Boolean)),
  WHATSAPP_SESSION_NAME: z.string().default('primary'),
  WHATSAPP_PORT: z.coerce.number().int().positive().default(3001),
  // Optional password protecting the WhatsApp pairing web UI on public hosts (e.g. Railway)
  WHATSAPP_PAIR_SECRET: optional,
  PORT: z.coerce.number().int().positive().optional(),

  // System ffmpeg binary path for video frame extraction
  FFMPEG_PATH: z.string().default('ffmpeg'),

  // 32-byte key (64 hex chars) used to encrypt users' AI API keys. Generate: openssl rand -hex 32
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex chars (openssl rand -hex 32)'),

  // Backblaze B2 (S3-compatible)
  B2_KEY_ID: optional,
  B2_APPLICATION_KEY: optional,
  B2_BUCKET: optional,
  B2_REGION: optional,
  B2_ENDPOINT: optional,
  // Set only if the bucket is public, e.g. https://f003.backblazeb2.com/file/my-bucket
  B2_PUBLIC_URL: optional,

  BUFFER_API_KEY: optional,
  BUFFER_API_URL: z.string().default('https://api.buffer.com'),
  ZERNIO_API_KEY: optional,
  ZERNIO_BASE_URL: z.string().default('https://zernio.com/api'),

  // IANA timezone used to interpret schedule times typed by the user.
  TIMEZONE: z.string().default('Europe/Paris'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('❌ Invalid environment configuration:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = Object.freeze(parsed.data);

export const logger = pino({
  level: config.LOG_LEVEL,
  transport: config.NODE_ENV === 'development' ? { target: 'pino-pretty' } : undefined,
});

/** Throw a clear error when a feature needs a key that isn't set. */
export function requireConfig(key) {
  const value = config[key];
  if (!value) throw new Error(`Missing required config: ${key}`);
  return value;
}
