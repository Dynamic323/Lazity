import { downloadMediaMessage } from '@whiskeysockets/baileys';
import pino from 'pino';

const silentLogger = pino({ level: 'silent' });

const WRAPPED_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
];

const CONTENT_KEYS = [
  'conversation',
  'extendedTextMessage',
  'imageMessage',
  'videoMessage',
  'documentMessage',
  'audioMessage',
  'interactiveResponseMessage',
  'buttonsResponseMessage',
  'listResponseMessage',
  'templateButtonReplyMessage',
];

/**
 * Strip WhatsApp wrapper nodes (ephemeral, viewOnce, documentWithCaption)
 * without descending into quotedMessage/contextInfo.
 */
export function unwrapMessageContent(message) {
  let current = message;
  while (current && typeof current === 'object') {
    const wrapper = WRAPPED_KEYS.find((k) => current[k]?.message);
    if (!wrapper) break;
    current = current[wrapper].message;
  }
  if (current && CONTENT_KEYS.some((k) => Object.prototype.hasOwnProperty.call(current, k))) {
    return current;
  }
  return current ?? null;
}

/** Extract plain text, media caption, or interactive button reply ID. */
export function getMessageText(msg) {
  const m = unwrapMessageContent(msg?.message);
  if (!m) return '';

  if (m.interactiveResponseMessage) {
    const flow = m.interactiveResponseMessage.nativeFlowResponseMessage;
    if (flow?.paramsJson) {
      try {
        const params = JSON.parse(flow.paramsJson);
        if (typeof params?.id === 'string' && params.id) return params.id;
      } catch {
        // ignore malformed json
      }
    }
    return m.interactiveResponseMessage.body?.text ?? '';
  }

  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedButtonId ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.singleSelectReply?.selectedRowId ||
    m.templateButtonReplyMessage?.selectedId ||
    ''
  ).trim();
}

/** Inspect whether a WhatsApp message carries a Lazity-supported image or video. */
export function getMediaDescriptor(msg) {
  const m = unwrapMessageContent(msg?.message);
  if (!m) return null;

  if (m.imageMessage) {
    return {
      type: 'IMAGE',
      mimeType: m.imageMessage.mimetype || 'image/jpeg',
      sizeBytes: Number(m.imageMessage.fileLength ?? 0) || undefined,
    };
  }
  if (m.videoMessage) {
    return {
      type: 'VIDEO',
      mimeType: m.videoMessage.mimetype || 'video/mp4',
      sizeBytes: Number(m.videoMessage.fileLength ?? 0) || undefined,
    };
  }
  if (m.documentMessage) {
    const mime = m.documentMessage.mimetype || '';
    const type = mime.startsWith('image/') ? 'IMAGE' : mime.startsWith('video/') ? 'VIDEO' : null;
    if (type) {
      return {
        type,
        mimeType: mime,
        sizeBytes: Number(m.documentMessage.fileLength ?? 0) || undefined,
      };
    }
  }
  return null;
}

/** Download the attached image/video directly from WhatsApp CDN into a Buffer. */
export async function downloadMediaBuffer(msg, sock) {
  return downloadMediaMessage(
    msg,
    'buffer',
    {},
    { logger: silentLogger, reuploadRequest: sock.updateMediaMessage },
  );
}
