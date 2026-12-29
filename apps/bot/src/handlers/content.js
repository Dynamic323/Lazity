import { config } from '@lazity/config';
import { accounts, content, publishing, PLATFORMS, PLATFORM_LABELS, ValidationError } from '@lazity/core';
import { renderPreview, platformToggleKeyboard, editPickerKeyboard, esc } from '../views.js';
import { parseScheduleInput, formatInZone } from '../time.js';

const TELEGRAM_DOWNLOAD_LIMIT = 20 * 1024 * 1024; // Bot API can't download bigger files

/** Platforms pre-selected for a draft: those with a connected account, else all. */
async function selectedFor(ctx, contentId) {
  ctx.session.selected ??= {};
  if (!ctx.session.selected[contentId]) {
    const connected = (await accounts.listAccounts(ctx.state.user.id)).filter((a) => a.active).map((a) => a.platform);
    ctx.session.selected[contentId] = connected.length ? [...new Set(connected)] : [...PLATFORMS];
  }
  return ctx.session.selected[contentId];
}

async function sendPreview(ctx, draft) {
  const { text, keyboard } = renderPreview(draft, await selectedFor(ctx, draft.id));
  await ctx.replyWithHTML(text, keyboard);
}

async function refreshPreview(ctx, contentId) {
  const draft = await content.getContent({ userId: ctx.state.user.id, contentId });
  const { text, keyboard } = renderPreview(draft, await selectedFor(ctx, contentId));
  await ctx.editMessageText(text, { parse_mode: 'HTML', ...keyboard }).catch(() => {});
}

async function createAndGenerate(ctx, input) {
  await ctx.sendChatAction('typing');
  const status = await ctx.reply('⏳ Thinking up captions…');
  const userId = ctx.state.user.id;
  const draft = await content.createContent({ userId, ...input });
  const withCaptions = await content.generateCaptions({ userId, contentId: draft.id });
  await ctx.deleteMessage(status.message_id).catch(() => {});
  await sendPreview(ctx, withCaptions);
}

async function downloadTelegramFile(ctx, file) {
  if (file.file_size && file.file_size > TELEGRAM_DOWNLOAD_LIMIT) {
    throw new ValidationError('Telegram bots can only download files up to 20 MB. Send a smaller/compressed file.');
  }
  const link = await ctx.telegram.getFileLink(file.file_id);
  const res = await fetch(link);
  if (!res.ok) throw new Error(`Telegram download failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function handlePublish(ctx, contentId, scheduledAt) {
  const platforms = await selectedFor(ctx, contentId);
  const { queued, skipped } = await publishing.schedulePublishing({
    userId: ctx.state.user.id, contentId, platforms, scheduledAt,
  });
  const when = scheduledAt ? `⏰ Scheduled for ${formatInZone(scheduledAt, config.TIMEZONE)}` : '🚀 Publishing now';
  const lines = [
    queued.length ? `${when}: ${queued.map((q) => PLATFORM_LABELS[q.platform]).join(', ')}` : '⚠️ Nothing was queued.',
    ...skipped.map((s) => `• ${PLATFORM_LABELS[s.platform]} skipped — ${s.reason}`),
  ];
  if (queued.length) lines.push("\nI'll message you with the result for each platform.");
  await ctx.reply(lines.join('\n'));
}

export function registerContentHandlers(bot) {
  // ---------- Inline buttons ----------
  bot.action(/^c:(\w+):([^:]+)(?::(\w+))?$/, async (ctx) => {
    const [, action, contentId, arg] = ctx.match;
    const userId = ctx.state.user.id;
    await ctx.answerCbQuery().catch(() => {});

    switch (action) {
      case 'plat':
        return ctx.editMessageReplyMarkup(platformToggleKeyboard(contentId, await selectedFor(ctx, contentId)).reply_markup);
      case 'tg': {
        const sel = await selectedFor(ctx, contentId);
        ctx.session.selected[contentId] = sel.includes(arg) ? sel.filter((p) => p !== arg) : [...sel, arg];
        return ctx.editMessageReplyMarkup(platformToggleKeyboard(contentId, ctx.session.selected[contentId]).reply_markup);
      }
      case 'back':
        return refreshPreview(ctx, contentId);
      case 'edit': {
        const draft = await content.getContent({ userId, contentId });
        return ctx.editMessageReplyMarkup(editPickerKeyboard(draft).reply_markup);
      }
      case 'ed': {
        const draft = await content.getContent({ userId, contentId });
        const current = draft.captions.find((c) => c.platform === arg)?.text ?? '';
        ctx.session.pending = { kind: 'edit', contentId, platform: arg };
        return ctx.replyWithHTML(`✏️ Send the new <b>${PLATFORM_LABELS[arg]}</b> caption (/cancel to abort). Current:\n\n<code>${esc(current)}</code>`);
      }
      case 'regen':
        ctx.session.pending = { kind: 'regen', contentId };
        return ctx.reply('🔄 Any feedback for the rewrite? (e.g. "shorter, more playful") — or send "-" for none.');
      case 'now':
        return handlePublish(ctx, contentId, null);
      case 'sch':
        ctx.session.pending = { kind: 'schedule', contentId };
        return ctx.reply(`⏰ When? (${config.TIMEZONE})\nExamples: "2027-01-15 14:30", "18:00", "in 2h"`);
      case 'cancel':
        await publishing.cancelContent({ userId, contentId });
        return ctx.editMessageText('🗑 Discarded.').catch(() => ctx.reply('🗑 Discarded.'));
      default:
        return undefined;
    }
  });

  // ---------- Media ----------
  bot.on('photo', async (ctx) => {
    const photo = ctx.message.photo.at(-1); // largest size
    const data = await downloadTelegramFile(ctx, photo);
    await createAndGenerate(ctx, {
      idea: ctx.message.caption,
      media: [{ type: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: photo.file_size, data }],
    });
  });

  bot.on('video', async (ctx) => {
    const video = ctx.message.video;
    const data = await downloadTelegramFile(ctx, video);
    await createAndGenerate(ctx, {
      idea: ctx.message.caption,
      media: [{ type: 'VIDEO', mimeType: video.mime_type, sizeBytes: video.file_size, data }],
    });
  });

  // Images/videos sent "as file" (uncompressed)
  bot.on('document', async (ctx) => {
    const doc = ctx.message.document;
    const type = doc.mime_type?.startsWith('image/') ? 'IMAGE' : doc.mime_type?.startsWith('video/') ? 'VIDEO' : null;
    if (!type) return ctx.reply('I only handle images and videos.');
    const data = await downloadTelegramFile(ctx, doc);
    await createAndGenerate(ctx, { idea: ctx.message.caption, media: [{ type, mimeType: doc.mime_type, sizeBytes: doc.file_size, data }] });
  });

  // ---------- Text: either answering a prompt, or a new idea ----------
  bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/')) return ctx.reply('Unknown command. Try /help');
    const pending = ctx.session.pending;
    const userId = ctx.state.user.id;

    if (pending?.kind === 'edit') {
      await content.updateCaption({ userId, contentId: pending.contentId, platform: pending.platform, text });
      ctx.session.pending = null;
      return sendPreview(ctx, await content.getContent({ userId, contentId: pending.contentId }));
    }

    if (pending?.kind === 'regen') {
      ctx.session.pending = null;
      await ctx.sendChatAction('typing');
      const draft = await content.generateCaptions({ userId, contentId: pending.contentId, feedback: text === '-' ? undefined : text });
      return sendPreview(ctx, draft);
    }

    if (pending?.kind === 'schedule') {
      const when = parseScheduleInput(text, config.TIMEZONE);
      if (!when) return ctx.reply('🤔 Couldn\'t read that time. Try "2027-01-15 14:30", "18:00" or "in 2h".');
      ctx.session.pending = null;
      return handlePublish(ctx, pending.contentId, when);
    }

    return createAndGenerate(ctx, { idea: text });
  });
}
