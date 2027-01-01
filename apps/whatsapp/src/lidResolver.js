import { isLidUser, isPnUser, jidNormalizedUser, jidDecode } from '@whiskeysockets/baileys';
import { loadLidMappingsFromDb } from './authStore.js';

/**
 * Baileys v7 LID ↔ Phone Number resolver (adapted from asamake's lidResolver.js).
 * Bridges `@lid` and `@s.whatsapp.net` using:
 *   1. Postgres-persisted `lid-mapping-*` rows loaded at startup
 *   2. Live `lid-mapping.update` events + `participantAlt`/`remoteJidAlt` hints
 *   3. Canonical async lookups via `sock.signalRepository.lidMapping`
 */
const lidToPhone = new Map();
const phoneToLids = new Map();
let attachedSock = null;

const digitsOnly = (v) => (v ? String(v).replace(/[^0-9]/g, '') : '');
const jidUser = (jid) => (jid ? String(jid).split('@')[0].split(':')[0] : '');

function safeNormalize(jid) {
  try {
    return jid ? jidNormalizedUser(jid) || '' : '';
  } catch {
    return '';
  }
}

export function addLidMapping(lid, phone) {
  const l = digitsOnly(lid);
  const p = digitsOnly(phone);
  if (!l || !p) return;
  lidToPhone.set(l, p);
  if (!phoneToLids.has(p)) phoneToLids.set(p, new Set());
  phoneToLids.get(p).add(l);
}

export async function warmLidMappings(sessionId) {
  const pairs = await loadLidMappingsFromDb(sessionId);
  for (const { lid, pn } of pairs) addLidMapping(lid, pn);
}

export function attachLidResolver(sock) {
  attachedSock = sock;
  sock.ev.on('lid-mapping.update', (update) => {
    const list = Array.isArray(update) ? update : [update];
    for (const entry of list) {
      if (entry?.lid && entry?.pn) addLidMapping(entry.lid, entry.pn);
    }
  });
}

export function resolveToPhone(jid) {
  if (!jid) return '';
  const clean = safeNormalize(jid) || String(jid).split(':')[0];
  if (isPnUser(clean)) return digitsOnly(jidUser(clean));
  if (isLidUser(clean)) return lidToPhone.get(digitsOnly(jidUser(clean))) || '';
  return digitsOnly(jidUser(clean));
}

export function resolveToLid(jid) {
  if (!jid) return '';
  const clean = safeNormalize(jid) || String(jid).split(':')[0];
  if (isLidUser(clean)) return digitsOnly(jidUser(clean));
  if (isPnUser(clean)) {
    const lids = phoneToLids.get(digitsOnly(jidUser(clean)));
    return lids?.size ? lids.values().next().value : '';
  }
  return '';
}

/** Extract all PN/LID hints from a Baileys message and seed the local map. */
export function getSenderIdentity(msg) {
  const key = msg?.key ?? {};
  const inputs = [key.remoteJid, key.remoteJidAlt, key.participant, key.participantAlt].filter(Boolean);

  const lidJid = inputs.find((j) => isLidUser(j));
  const pnJid = inputs.find((j) => isPnUser(j));
  if (lidJid && pnJid) addLidMapping(jidUser(lidJid), jidUser(pnJid));

  let phone = pnJid ? digitsOnly(jidUser(pnJid)) : '';
  let lid = lidJid ? digitsOnly(jidUser(lidJid)) : '';
  if (!phone && lid) phone = lidToPhone.get(lid) || '';
  if (!lid && phone) lid = resolveToLid(`${phone}@s.whatsapp.net`);

  const candidates = new Set();
  if (phone) candidates.add(phone);
  if (lid) candidates.add(lid);
  for (const j of inputs) {
    const d = digitsOnly(jidUser(j));
    if (d) candidates.add(d);
  }
  if (phone && phoneToLids.has(phone)) {
    for (const l of phoneToLids.get(phone)) candidates.add(l);
  }

  return { phone: phone || null, lid: lid || null, candidates: [...candidates] };
}

/** Authoritative async PN lookup via Baileys' signalRepository when local map misses. */
export async function resolvePhoneAsync(jid) {
  const sync = resolveToPhone(jid);
  if (sync) return sync;
  if (isLidUser(jid) && attachedSock?.signalRepository?.lidMapping?.getPNForLID) {
    try {
      const pn = await attachedSock.signalRepository.lidMapping.getPNForLID(jid);
      const user = pn ? jidDecode(pn)?.user : null;
      if (user) {
        addLidMapping(jidUser(jid), user);
        return digitsOnly(user);
      }
    } catch {
      // fall through
    }
  }
  return null;
}
