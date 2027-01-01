import { config, logger } from '@lazity/config';
import {
  accounts,
  ai,
  aiProviders,
  content,
  publishing,
  style,
  users,
  time,
  PLATFORMS,
  PLATFORM_LABELS,
  DEFAULT_PROVIDER,
  ValidationError,
  NotFoundError,
} from '@lazity/core';
import { getMessageText, getMediaDescriptor, downloadMediaBuffer } from '../messageUtils.js';

const STATUS_ICON = {
  DRAFT: '📝', AWAITING_APPROVAL: '👀', SCHEDULED: '⏰', PROCESSING: '⚙️', PUBLISHED: '✅', FAILED: '❌', CANCELLED: '🚫',
};

const HELP = `*Lazity* — create once, let AI handle the rest.

*Post something:* just send me
• a text idea
• a photo or video (add a caption for context)

I'll write captions for each platform, then reply with a number to edit, regenerate, pick platforms, publish now or schedule.

*Commands* (use / or .)
/setai <openai|claude|gemini> <apiKey> [model] — set your AI key (required)
/ai — show AI settings · /aimodel <model> · /removeai
/status — recent posts & per-platform status
/style — view your writing style
/setstyle <field> <value> — e.g. /setstyle tone witty and direct
/addexample <text> — add a sample of your writing
/accounts — connected social accounts
/addaccount <platform> <accountId> [buffer|zernio] [name]
/cancel — cancel the current prompt`;

// Per-chat in-memory workflow state (matches Telegraf session in apps/bot)
const sessions = new Map();
function getSession(jid) {
  let s = sessions.get(jid);
  if (!s) {
    s = { activeContentId: null, selected: {}, pending: null };
    sessions.set(jid, s);
  }
  return s;
}

async function selectedFor(session, userId, contentId) {
  if (!session.selected[contentId]) {
    const connected = (await accounts.listAccounts(userId)).filter((a) => a.active).map((a) => a.platform);
    session.selected[contentId] = connected.length ? [...new Set(connected)] : [...PLATFORMS];
  }
  return session.selected[contentId];
}

function renderPreview(draft, selected) {
  const blocks = draft.captions.map((c, idx) => {
    const mark = selected.includes(c.platform) ? '☑️' : '⬜';
    return `${mark} *${idx + 1}. ${PLATFORM_LABELS[c.platform]}*${c.edited ? ' _(edited)_' : ''}\n${c.text}`;
  });
  return [
    `*Draft* · ${draft.media.length ? `${draft.media.length} media` : 'text only'}`,
    '',
    ...blocks,
    '',
    'Reply with a number:',
    '*1* Edit a caption · *2* Regenerate',
    '*3* Toggle platforms · *4* Publish now',
    '*5* Schedule · *0* Discard',
  ].join('\n');
}

function renderStatusLine(item) {
  const title = (item.idea ?? 'Media post').slice(0, 50);
  const ts = item.createdAt.toISOString().slice(0, 16).replace('T', ' ');
  const jobs = item.jobs.length
    ? item.jobs.map((j) => `  ${STATUS_ICON[j.status] ?? '•'} ${PLATFORM_LABELS[j.platform]}${j.lastError ? ` — ${j.lastError.slice(0, 80)}` : ''}`).join('\n')
    : '  (not published yet)';
  return `${STATUS_ICON[item.status] ?? '•'} *${title}* (${ts})\n${jobs}`;
}

export async function handleLazityMessage({ sock, client, msg, jid, identity }) {
  const react = (emoji) => sock.sendMessage(jid, { react: { text: emoji, key: msg.key } }).catch(() => {});
  const reply = (text) => client.sendTrackedMessage(jid, { text }, { quoted: msg });

  try {
    const user = await users.findOrCreateByWhatsApp({
      phone: identity.phone,
      lid: identity.lid,
      name: msg.pushName || undefined,
    });
    const session = getSession(jid);
    const text = getMessageText(msg);
    const mediaDesc = getMediaDescriptor(msg);

    // 1. Slash or dot commands (only when no media is attached)
    if (!mediaDesc && (text.startsWith('/') || text.startsWith('.'))) {
      await handleCommand({ text, user, session, reply, sock, jid, msg });
      return;
    }

    // 2. Answering an active prompt (edit / regen / schedule / toggle platforms)
    if (!mediaDesc && session.pending) {
      await handlePending({ text, user, session, reply, react, sock, jid });
      return;
    }

    // 3. Numbered menu action on the active draft
    if (!mediaDesc && session.activeContentId && /^[0-5]$/.test(text)) {
      await handleMenuAction({ choice: text, user, session, reply });
      return;
    }

    // 4. New content intake (text idea, photo, video, or media document)
    if (!text && !mediaDesc) return;

    await react('⏳');
    await sock.sendPresenceUpdate('composing', jid).catch(() => {});
    try {
      const media = [];
      if (mediaDesc) {
        const buffer = await downloadMediaBuffer(msg, sock);
        media.push({ ...mediaDesc, data: buffer });
      }
      const draft = await content.createContent({ userId: user.id, idea: text || undefined, source: 'whatsapp', media });
      const withCaptions = await content.generateCaptions({ userId: user.id, contentId: draft.id });
      session.activeContentId = withCaptions.id;
      const sel = await selectedFor(session, user.id, withCaptions.id);
      await reply(renderPreview(withCaptions, sel));
      await react('');
    } finally {
      await sock.sendPresenceUpdate('paused', jid).catch(() => {});
    }
  } catch (err) {
    await react('❌');
    const userFacing = err instanceof ValidationError || err instanceof NotFoundError;
    if (!userFacing) logger.error({ err }, 'whatsapp handler error');
    await reply(userFacing ? `⚠️ ${err.message}` : '💥 Something went wrong. Check the logs.').catch(() => {});
  }
}

async function handleCommand({ text, user, session, reply, sock, jid, msg }) {
  const [rawCmd, ...args] = text.slice(1).trim().split(/\s+/);
  const cmd = (rawCmd || '').toLowerCase();

  switch (cmd) {
    case 'start':
    case 'help':
      return reply(HELP);

    case 'cancel':
      session.pending = null;
      return reply('👌 Cancelled.');

    case 'setai': {
      const [provider, apiKey, model] = args;
      // Best-effort delete (works in self-chat; in dedicated DMs remind user to delete locally too)
      if (msg.key.fromMe) await sock.sendMessage(jid, { delete: msg.key }).catch(() => {});
      if (!provider || !apiKey) {
        const list = aiProviders.listAiProviders().map((p) => `• ${p.name} (default: ${p.defaultModel})`).join('\n');
        return reply(`Usage: /setai <provider> <apiKey> [model]\n\nProviders:\n${list}\n\n("claude" works as an alias for anthropic)`);
      }
      const s = await ai.setAiKey(user.id, { provider, apiKey, model });
      const note = msg.key.fromMe
        ? 'I deleted your key message from chat.'
        : 'Tip: delete your previous message for everyone so the key isn\'t left in chat history.';
      return reply(`🔐 Key verified & saved (encrypted).\n*${s.label}* · \`${s.model}\` · ${s.keyHint}\n\n${note}`);
    }

    case 'ai': {
      const s = await ai.getAiSettings(user.id);
      if (!s) return reply('No AI key set. Use /setai <openai|claude|gemini> <apiKey> [model]');
      return reply(`🤖 *${s.label}*\nModel: \`${s.model}\`\nKey: ${s.keyHint}`);
    }

    case 'aimodel': {
      const [model] = args;
      if (!model) return reply('Usage: /aimodel <model-name>');
      const s = await ai.setAiModel(user.id, model);
      return reply(`✅ Now using \`${s.model}\`.`);
    }

    case 'removeai':
      await ai.removeAiKey(user.id);
      return reply('🗑 AI key removed.');

    case 'status': {
      const items = await content.listRecentContent({ userId: user.id, limit: 5 });
      if (!items.length) return reply('Nothing yet. Send me an idea, photo, or video!');
      return reply(items.map(renderStatusLine).join('\n\n'));
    }

    case 'style': {
      const s = await style.getStyle(user.id);
      return reply([
        '🎨 *Your writing style*',
        '',
        `*tone*: ${s.tone}`,
        `*language*: ${s.language}`,
        `*emojiUsage*: ${s.emojiUsage}`,
        `*hashtagPreference*: ${s.hashtagPreference}`,
        `*captionLength*: ${s.captionLength}`,
        `*avoidWords*: ${s.avoidWords.join(', ') || '—'}`,
        `*examples*: ${s.examples.length}`,
        `*platformInstructions*: ${JSON.stringify(s.platformInstructions)}`,
        '',
        'Edit: /setstyle <field> <value>',
        'Platform-specific: /setstyle LINKEDIN no emojis',
      ].join('\n'));
    }

    case 'setstyle': {
      const [field, ...rest] = args;
      const value = rest.join(' ');
      if (!field || !value) return reply('Usage: /setstyle <field> <value>');
      const platform = field.toUpperCase();
      if (PLATFORM_LABELS[platform]) {
        const current = await style.getStyle(user.id);
        await style.updateStyle(user.id, { platformInstructions: { ...current.platformInstructions, [platform]: value } });
      } else {
        await style.updateStyle(user.id, { [field]: value });
      }
      return reply(`✅ Updated ${field}.`);
    }

    case 'addexample': {
      const ex = args.join(' ').trim();
      if (!ex) return reply('Usage: /addexample <a post you wrote>');
      const s = await style.getStyle(user.id);
      await style.updateStyle(user.id, { examples: [...s.examples, ex].slice(-10) });
      return reply(`✅ Example saved (${Math.min(s.examples.length + 1, 10)}/10).`);
    }

    case 'accounts': {
      const list = (await accounts.listAccounts(user.id)).filter((a) => a.active);
      if (!list.length) {
        const routing = Object.entries(DEFAULT_PROVIDER).map(([p, prov]) => `${PLATFORM_LABELS[p]}→${prov}`).join(', ');
        return reply(`No accounts connected.\n\nAdd one: /addaccount instagram <bufferChannelId>\nDefault routing: ${routing}`);
      }
      return reply(list.map((a) => `• *${PLATFORM_LABELS[a.platform]}* via ${a.provider} — \`${a.providerAccountId}\`${a.displayName ? ` (${a.displayName})` : ''}`).join('\n'));
    }

    case 'addaccount': {
      const [platform, providerAccountId, provider, ...name] = args;
      if (!platform || !providerAccountId) return reply('Usage: /addaccount <platform> <accountId> [buffer|zernio] [display name]');
      const acc = await accounts.addAccount(user.id, {
        platform,
        providerAccountId,
        provider: provider?.toLowerCase(),
        displayName: name.join(' ') || undefined,
      });
      return reply(`✅ ${PLATFORM_LABELS[acc.platform]} connected via ${acc.provider}.`);
    }

    default:
      return reply('Unknown command. Send /help to see available commands.');
  }
}

async function handleMenuAction({ choice, user, session, reply }) {
  const contentId = session.activeContentId;

  if (choice === '1') {
    const draft = await content.getContent({ userId: user.id, contentId });
    session.pending = { kind: 'pick-edit', contentId, platforms: draft.captions.map((c) => c.platform) };
    const list = draft.captions.map((c, i) => `*${i + 1}* ${PLATFORM_LABELS[c.platform]}`).join('\n');
    return reply(`✏️ Which platform do you want to edit? Reply with the number (/cancel to abort):\n\n${list}`);
  }

  if (choice === '2') {
    session.pending = { kind: 'regen', contentId };
    return reply('🔄 Any feedback for the rewrite? (e.g. "shorter, more playful") — or reply "-" for none.');
  }

  if (choice === '3') {
    const sel = await selectedFor(session, user.id, contentId);
    session.pending = { kind: 'toggle-platforms', contentId };
    const list = PLATFORMS.map((p, i) => `${sel.includes(p) ? '☑️' : '⬜'} *${i + 1}* ${PLATFORM_LABELS[p]}`).join('\n');
    return reply(`🎯 Reply with platform numbers to toggle (e.g. "1 4") or "done":\n\n${list}`);
  }

  if (choice === '4') {
    return publishDraft({ user, session, contentId, scheduledAt: null, reply });
  }

  if (choice === '5') {
    session.pending = { kind: 'schedule', contentId };
    return reply(`⏰ When? (${config.TIMEZONE})\nExamples: "2027-01-15 14:30", "18:00", "in 2h"`);
  }

  if (choice === '0') {
    await publishing.cancelContent({ userId: user.id, contentId });
    session.activeContentId = null;
    session.pending = null;
    return reply('🗑 Draft discarded.');
  }
}

async function handlePending({ text, user, session, reply, react, sock, jid }) {
  const p = session.pending;

  if (p.kind === 'pick-edit') {
    const idx = Number(text) - 1;
    const platform = p.platforms[idx];
    if (!platform) return reply('Reply with a valid platform number (or /cancel).');
    const draft = await content.getContent({ userId: user.id, contentId: p.contentId });
    const current = draft.captions.find((c) => c.platform === platform)?.text ?? '';
    session.pending = { kind: 'edit', contentId: p.contentId, platform };
    return reply(`✏️ Send the new *${PLATFORM_LABELS[platform]}* caption (/cancel to abort).\n\nCurrent:\n${current}`);
  }

  if (p.kind === 'edit') {
    await content.updateCaption({ userId: user.id, contentId: p.contentId, platform: p.platform, text });
    session.pending = null;
    const draft = await content.getContent({ userId: user.id, contentId: p.contentId });
    return reply(renderPreview(draft, await selectedFor(session, user.id, p.contentId)));
  }

  if (p.kind === 'regen') {
    session.pending = null;
    await react('⏳');
    await sock.sendPresenceUpdate('composing', jid).catch(() => {});
    try {
      const draft = await content.generateCaptions({
        userId: user.id,
        contentId: p.contentId,
        feedback: text === '-' ? undefined : text,
      });
      await reply(renderPreview(draft, await selectedFor(session, user.id, p.contentId)));
      await react('');
    } finally {
      await sock.sendPresenceUpdate('paused', jid).catch(() => {});
    }
    return;
  }

  if (p.kind === 'toggle-platforms') {
    if (text.toLowerCase() === 'done') {
      session.pending = null;
      const draft = await content.getContent({ userId: user.id, contentId: p.contentId });
      return reply(renderPreview(draft, await selectedFor(session, user.id, p.contentId)));
    }
    const sel = new Set(await selectedFor(session, user.id, p.contentId));
    const nums = text.split(/[\s,]+/).map(Number).filter((n) => n >= 1 && n <= PLATFORMS.length);
    if (!nums.length) return reply('Send platform numbers (1–5) to toggle, or "done".');
    for (const n of nums) {
      const plat = PLATFORMS[n - 1];
      if (sel.has(plat)) sel.delete(plat);
      else sel.add(plat);
    }
    session.selected[p.contentId] = [...sel];
    const list = PLATFORMS.map((pl, i) => `${sel.has(pl) ? '☑️' : '⬜'} *${i + 1}* ${PLATFORM_LABELS[pl]}`).join('\n');
    return reply(`Updated platforms (send more numbers or "done"):\n\n${list}`);
  }

  if (p.kind === 'schedule') {
    const when = time.parseScheduleInput(text, config.TIMEZONE);
    if (!when) return reply('🤔 Couldn\'t read that time. Try "2027-01-15 14:30", "18:00" or "in 2h" (or /cancel).');
    session.pending = null;
    return publishDraft({ user, session, contentId: p.contentId, scheduledAt: when, reply });
  }
}

async function publishDraft({ user, session, contentId, scheduledAt, reply }) {
  const platforms = await selectedFor(session, user.id, contentId);
  const { queued, skipped } = await publishing.schedulePublishing({
    userId: user.id,
    contentId,
    platforms,
    scheduledAt,
  });
  if (queued.length) session.activeContentId = null;

  const when = scheduledAt ? `⏰ Scheduled for ${time.formatInZone(scheduledAt, config.TIMEZONE)}` : '🚀 Publishing now';
  const lines = [
    queued.length ? `${when}: ${queued.map((q) => PLATFORM_LABELS[q.platform]).join(', ')}` : '⚠️ Nothing was queued.',
    ...skipped.map((s) => `• ${PLATFORM_LABELS[s.platform]} skipped — ${s.reason}`),
  ];
  if (queued.length) lines.push("\nI'll message you here with the result for each platform.");
  return reply(lines.join('\n'));
}
