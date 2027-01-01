import makeWASocket, {
  fetchLatestBaileysVersion,
  DisconnectReason,
  makeCacheableSignalKeyStore,
  isJidStatusBroadcast,
  Browsers,
} from '@whiskeysockets/baileys';
import EventEmitter from 'node:events';
import pino from 'pino';
import QRCode from 'qrcode';
import qrcodeTerminal from 'qrcode-terminal';
import NodeCache from 'node-cache';
import { config, logger } from '@lazity/config';
import { usePostgresAuthState, hasRegisteredAuth, clearAuthState } from './authStore.js';
import { warmLidMappings, attachLidResolver, getSenderIdentity, resolvePhoneAsync, addLidMapping } from './lidResolver.js';

const silentLogger = pino({ level: 'silent' });
const FALLBACK_WA_VERSION = [2, 3000, 1015901307];
const RECONNECT_BASE_MS = 3_000;
const RECONNECT_MAX_MS = 60_000;

/**
 * Single persistent Baileys socket manager for Lazity.
 * Emits pairing/status events for the WebSocket pairing UI:
 *   'state' -> { state, user?, qrDataUrl?, pairCode?, message? }
 */
export class WhatsAppClient extends EventEmitter {
  constructor({ sessionId = config.WHATSAPP_SESSION_NAME, onMessage } = {}) {
    super();
    this.sessionId = sessionId;
    this.onMessage = onMessage;

    this.sock = null;
    this.state = 'idle'; // idle | pairing | connecting | open | logged_out
    this.user = null;
    this.lastQrDataUrl = null;
    this.lastPairCode = null;
    this.statusMessage = 'Not connected';

    this.retries = 0;
    this.reconnectTimer = null;
    this.pairCodeTimer = null;
    this.shuttingDown = false;
    this.pairingMode = null; // 'qr' | 'pair' | null
    this.pairingPhone = null;

    // In-memory store for Baileys `getMessage` (needed for message delivery retries)
    this.msgStore = new NodeCache({ stdTTL: 600, checkperiod: 120, maxKeys: 2000, useClones: false });
    this.msgRetryCounterCache = new NodeCache({ stdTTL: 600, checkperiod: 120 });

    // Loop guard for WHATSAPP_MODE=self: remembers IDs of messages sent by Lazity itself
    this.botSentIds = new NodeCache({ stdTTL: 300, checkperiod: 60, useClones: false });
  }

  getSnapshot() {
    return {
      state: this.state,
      mode: config.WHATSAPP_MODE,
      user: this.user,
      qrDataUrl: this.lastQrDataUrl,
      pairCode: this.lastPairCode,
      message: this.statusMessage,
    };
  }

  _emitState(patch = {}) {
    Object.assign(this, patch);
    this.emit('state', this.getSnapshot());
  }

  /** Boot on app startup: auto-connect if already paired in Postgres; otherwise wait for pairing UI (or terminal QR). */
  async boot() {
    await warmLidMappings(this.sessionId);
    const registered = await hasRegisteredAuth(this.sessionId);
    if (registered) {
      logger.info({ sessionId: this.sessionId }, 'WhatsApp session found in Postgres — connecting');
      await this._connect({ mode: null });
    } else {
      logger.info(
        { url: `http://localhost:${config.WHATSAPP_PORT}` },
        'No WhatsApp session yet — open the pairing page to scan QR or enter a phone pairing code',
      );
      this._emitState({ state: 'idle', statusMessage: 'Ready to pair — choose QR Code or Pairing Code' });
    }
  }

  /** Triggered from the pairing WebSocket UI to start a fresh QR or Phone-Code pairing. */
  async startPairing(mode, phone = null) {
    this._clearTimers();
    this._teardownSocket();

    this.pairingMode = mode;
    this.pairingPhone = phone ? String(phone).replace(/[^0-9]/g, '') : null;
    this.lastQrDataUrl = null;
    this.lastPairCode = null;
    this.user = null;

    // Wipe any stale/partial auth state before pairing a new device
    await clearAuthState(this.sessionId);
    this._emitState({ state: 'pairing', statusMessage: 'Connecting to WhatsApp servers...' });
    await this._connect({ mode, phone: this.pairingPhone });
  }

  /** Unlink/reset the current session so a different WhatsApp account can be paired. */
  async resetSession() {
    this._clearTimers();
    try {
      await this.sock?.logout?.();
    } catch {
      // ignore if already closed
    }
    this._teardownSocket();
    await clearAuthState(this.sessionId);
    this.pairingMode = null;
    this.pairingPhone = null;
    this._emitState({
      state: 'idle',
      user: null,
      lastQrDataUrl: null,
      lastPairCode: null,
      statusMessage: 'Session cleared. Ready to pair.',
    });
  }

  async shutdown() {
    this.shuttingDown = true;
    this._clearTimers();
    this._teardownSocket();
  }

  _clearTimers() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pairCodeTimer) clearTimeout(this.pairCodeTimer);
    this.reconnectTimer = null;
    this.pairCodeTimer = null;
  }

  _teardownSocket() {
    if (!this.sock) return;
    try {
      this.sock.ev.removeAllListeners();
      this.sock.end(new Error('Reconnecting'));
    } catch {
      // ignore
    }
    this.sock = null;
  }

  async _connect({ mode, phone }) {
    if (this.shuttingDown) return;
    this._teardownSocket();

    const { state, saveCreds } = await usePostgresAuthState(this.sessionId);

    let version = FALLBACK_WA_VERSION;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch (err) {
      logger.warn({ err: err.message }, 'fetchLatestBaileysVersion failed, using fallback');
    }

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, silentLogger),
      },
      logger: silentLogger,
      browser: Browsers.macOS('Chrome'),
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      getMessage: async (key) => this.msgStore.get(`${key.remoteJid}:${key.id}`),
      msgRetryCounterCache: this.msgRetryCounterCache,
      connectTimeoutMs: 60_000,
      keepAliveIntervalMs: 30_000,
      defaultQueryTimeoutMs: 30_000,
      retryRequestDelayMs: 500,
      maxMsgRetryCount: 3,
    });

    this.sock = sock;
    attachLidResolver(sock);

    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds();
      } catch (err) {
        logger.error({ err: err.message }, 'failed to persist WhatsApp creds');
      }
    });

    // Pairing-code mode: request 8-char code 5s after socket init (outside connection.update to avoid races)
    if (mode === 'pair' && phone && !sock.authState.creds.registered) {
      this._emitState({ statusMessage: 'Requesting pairing code...' });
      this.pairCodeTimer = setTimeout(async () => {
        if (this.sock !== sock || sock.authState.creds.registered) return;
        try {
          const code = await sock.requestPairingCode(phone);
          logger.info({ phone }, 'WhatsApp pairing code generated');
          this._emitState({
            state: 'pairing',
            lastPairCode: code,
            statusMessage: 'Enter this code in WhatsApp → Linked Devices → Link with phone number',
          });
        } catch (err) {
          logger.error({ err: err.message }, 'requestPairingCode failed');
          this._emitState({ state: 'idle', statusMessage: `Pairing code failed: ${err.message}` });
          this._teardownSocket();
        }
      }, 5_000);
    }

    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (this.sock !== sock) return;

      if (qr && mode !== 'pair') {
        try {
          const qrDataUrl = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
          qrcodeTerminal.generate(qr, { small: true });
          this._emitState({
            state: 'pairing',
            lastQrDataUrl: qrDataUrl,
            statusMessage: 'Scan QR code in WhatsApp → Settings → Linked Devices',
          });
        } catch (err) {
          logger.warn({ err: err.message }, 'failed to render QR');
        }
      }

      if (connection === 'open') {
        this.retries = 0;
        this.pairingMode = null;
        this.pairingPhone = null;

        const rawId = sock.user?.id || '';
        const phoneNum = rawId.split(':')[0]?.split('@')[0] || '';
        const rawLid = sock.user?.lid || '';
        const lidNum = rawLid.split(':')[0]?.split('@')[0] || '';
        if (lidNum && phoneNum) addLidMapping(lidNum, phoneNum);

        const user = { name: sock.user?.name || 'WhatsApp User', number: phoneNum, lid: lidNum };
        logger.info({ user, mode: config.WHATSAPP_MODE }, '✅ WhatsApp connected');
        this._emitState({
          state: 'open',
          user,
          lastQrDataUrl: null,
          lastPairCode: null,
          statusMessage: `Connected as ${user.name} (+${user.number})`,
        });
      }

      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        logger.warn({ code, reason: lastDisconnect?.error?.message }, 'WhatsApp connection closed');

        if (code === DisconnectReason.loggedOut || code === DisconnectReason.badSession) {
          logger.error({ code }, 'WhatsApp session logged out / invalid — clearing stored auth');
          await clearAuthState(this.sessionId);
          this._emitState({
            state: 'logged_out',
            user: null,
            lastQrDataUrl: null,
            lastPairCode: null,
            statusMessage: 'Logged out from WhatsApp. Pair again to reconnect.',
          });
          return;
        }

        if (code === DisconnectReason.connectionReplaced) {
          logger.error('WhatsApp connection replaced by another instance (440) — stopping reconnect');
          this._emitState({
            state: 'idle',
            statusMessage: 'Connection replaced by another Lazity instance. Stop duplicates and reconnect.',
          });
          return;
        }

        // During initial QR/pair handshake, WhatsApp closes with 515 or 405 before final open
        if (this.pairingMode && (code === DisconnectReason.restartRequired || code === 405)) {
          const delay = code === 405 ? 5_000 : 3_000;
          this._emitState({ state: 'connecting', statusMessage: 'Finalizing pairing...' });
          this.reconnectTimer = setTimeout(() => this._connect({ mode: this.pairingMode, phone: this.pairingPhone }), delay);
          return;
        }

        if (this.shuttingDown) return;

        // Standard exponential backoff for live sessions
        this.retries += 1;
        const delay = Math.min(RECONNECT_BASE_MS * Math.pow(2, this.retries - 1), RECONNECT_MAX_MS);
        this._emitState({
          state: 'connecting',
          statusMessage: `Reconnecting in ${Math.round(delay / 1000)}s (attempt ${this.retries})...`,
        });
        this.reconnectTimer = setTimeout(() => this._connect({ mode: null }), delay);
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      for (const msg of messages) {
        try {
          await this._handleIncoming(sock, msg);
        } catch (err) {
          logger.error({ err: err.message }, 'error handling incoming WhatsApp message');
        }
      }
    });
  }

  async _handleIncoming(sock, msg) {
    const jid = msg?.key?.remoteJid;
    if (!jid || isJidStatusBroadcast(jid)) return;
    if (msg.message?.protocolMessage || msg.message?.reactionMessage) return;

    // Cache message payload for Baileys retry mechanism
    if (msg.key?.id && msg.message) {
      this.msgStore.set(`${jid}:${msg.key.id}`, msg.message);
    }

    // Never respond inside group chats (Lazity is a personal 1-on-1 studio)
    if (jid.endsWith('@g.us')) return;

    const myPhone = this.user?.number || '';
    const myLid = this.user?.lid || '';
    const identity = getSenderIdentity(msg);
    if (!identity.phone && identity.lid) {
      identity.phone = await resolvePhoneAsync(`${identity.lid}@lid`);
      if (identity.phone && !identity.candidates.includes(identity.phone)) {
        identity.candidates.push(identity.phone);
      }
    }

    const isSelfChat =
      (myPhone && identity.candidates.includes(myPhone)) ||
      (myLid && identity.candidates.includes(myLid));

    if (config.WHATSAPP_MODE === 'self') {
      // Self mode: ONLY accept messages YOU send to your own "Message Yourself" chat,
      // and strictly ignore messages Lazity itself just sent (prevents infinite loops!).
      if (!msg.key.fromMe || !isSelfChat) return;
      if (msg.key.id && this.botSentIds.has(msg.key.id)) return;
    } else {
      // Dedicated mode (recommended): separate bot number. Ignore own outgoing messages.
      if (msg.key.fromMe) return;
      const allowed = config.WHATSAPP_ALLOWED_NUMBERS;
      if (allowed.length && !identity.candidates.some((id) => allowed.includes(id))) {
        logger.warn({ candidates: identity.candidates }, 'unauthorized WhatsApp sender ignored');
        return;
      }
    }

    if (this.onMessage) {
      await this.onMessage({ sock, client: this, msg, jid, identity });
    }
  }

  /** Send a message through the live socket, recording its ID for self-mode loop guard and retry cache. */
  async sendTrackedMessage(jid, content, opts = {}) {
    if (!this.sock || this.state !== 'open') {
      throw new Error('WhatsApp socket is not connected');
    }
    const sent = await this.sock.sendMessage(jid, content, opts);
    if (sent?.key?.id) {
      this.botSentIds.set(sent.key.id, true);
      if (sent.message) this.msgStore.set(`${jid}:${sent.key.id}`, sent.message);
    }
    return sent;
  }

  /** Deliver a background notification from `apps/worker` over this single live socket. */
  async sendNotification({ phone, lid, text }) {
    if (!this.sock || this.state !== 'open') {
      logger.warn('cannot send WhatsApp notification — socket not open');
      return;
    }
    const jid = phone
      ? `${String(phone).replace(/[^0-9]/g, '')}@s.whatsapp.net`
      : lid
        ? `${String(lid).replace(/[^0-9]/g, '')}@lid`
        : null;
    if (!jid) return;
    await this.sendTrackedMessage(jid, { text });
  }
}
