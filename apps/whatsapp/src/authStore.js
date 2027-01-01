import { proto, initAuthCreds, BufferJSON } from '@whiskeysockets/baileys';
import { prisma } from '@lazity/db';
import { security } from '@lazity/core';

const serialize = (value) => security.encrypt(JSON.stringify(value, BufferJSON.replacer));
const deserialize = (encrypted) => JSON.parse(security.decrypt(encrypted), BufferJSON.reviver);

async function readKey(sessionId, key) {
  const row = await prisma.whatsappAuth.findUnique({ where: { sessionId_key: { sessionId, key } } });
  return row ? deserialize(row.value) : null;
}

async function writeKey(sessionId, key, value) {
  const encrypted = serialize(value);
  await prisma.whatsappAuth.upsert({
    where: { sessionId_key: { sessionId, key } },
    create: { sessionId, key, value: encrypted },
    update: { value: encrypted },
  });
}

async function removeKey(sessionId, key) {
  await prisma.whatsappAuth.deleteMany({ where: { sessionId, key } });
}

/**
 * Postgres-backed, AES-256-GCM encrypted Baileys AuthenticationState.
 * Stores BOTH creds and every Signal key (pre-keys, sessions, lid-mappings, etc.)
 * so container restarts never lose ratchet state or trigger "Bad MAC" errors.
 */
export async function usePostgresAuthState(sessionId) {
  const creds = (await readKey(sessionId, 'creds')) ?? initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        async get(type, ids) {
          if (!ids.length) return {};
          const dbKeys = ids.map((id) => `${type}-${id}`);
          const rows = await prisma.whatsappAuth.findMany({
            where: { sessionId, key: { in: dbKeys } },
          });
          const byKey = new Map(rows.map((r) => [r.key, r.value]));
          const out = {};
          for (const id of ids) {
            const raw = byKey.get(`${type}-${id}`);
            if (!raw) continue;
            let val = deserialize(raw);
            if (type === 'app-state-sync-key' && val) {
              val = proto.Message.AppStateSyncKeyData.fromObject(val);
            }
            out[id] = val;
          }
          return out;
        },
        async set(data) {
          const ops = [];
          for (const [category, entries] of Object.entries(data)) {
            for (const [id, value] of Object.entries(entries)) {
              const key = `${category}-${id}`;
              if (value) ops.push(writeKey(sessionId, key, value));
              else ops.push(removeKey(sessionId, key));
            }
          }
          if (ops.length) await Promise.all(ops);
        },
      },
    },
    async saveCreds() {
      await writeKey(sessionId, 'creds', creds);
    },
  };
}

export async function hasRegisteredAuth(sessionId) {
  const creds = await readKey(sessionId, 'creds').catch(() => null);
  return Boolean(creds?.registered);
}

export async function clearAuthState(sessionId) {
  await prisma.whatsappAuth.deleteMany({ where: { sessionId } });
}

/** Load all stored Baileys `lid-mapping-*` entries from Postgres to warm lidResolver. */
export async function loadLidMappingsFromDb(sessionId) {
  const rows = await prisma.whatsappAuth.findMany({
    where: { sessionId, key: { startsWith: 'lid-mapping-' } },
  });
  const pairs = [];
  for (const row of rows) {
    try {
      const val = deserialize(row.value);
      const id = row.key.slice('lid-mapping-'.length);
      if (id.endsWith('_reverse')) {
        pairs.push({ lid: id.slice(0, -'_reverse'.length), pn: String(val) });
      } else {
        pairs.push({ lid: String(val), pn: id });
      }
    } catch {
      // ignore malformed entry
    }
  }
  return pairs;
}
