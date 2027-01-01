import { Markup } from 'telegraf';
import { config } from '@lazity/config';
import { accounts, ai, content, publishing, PLATFORMS, PLATFORM_LABELS, ValidationError } from '@lazity/core';
import {
  renderPreview,
  renderSingleCaption,
  platformToggleKeyboard,
  renderRegenPicker,
  renderSchedulePicker,
  cancelKeyboard,
  platformTag,
  esc,
} from '../views.js';
import { parseScheduleInput, formatInZone } from '../time.js';
import { handleMenuPendingText, showScreen } from './menus.js';

const TELEGRAM_DOWNLOAD_LIMIT = 20 * 1024 * 1024;

const REGEN_PRESETS = {
  short: 'Make every caption noticeably shorter and tighter.',
  punchy: 'Make every caption punchier with a stronger opening hook.',
  pro: 'Make the tone slightly more polished and professional while staying natural.',
  casual: 'Make the tone warmer, more casual and conversational.',
  fresh: undefined,
};

function resolveSchedulePreset(preset, timeZone) {
  const now = new Date();
  if (preset === '30m') return new Date(now.getTime() + 30 * 60e3);
  if (preset === '1h') return new Date(now.getTime() + 60 * 60e3);
  if (preset === '3h') return new Date(now.getTime() + 3 * 60 * 60e3);
  if (preset === '18') return parseScheduleInput('18:00', timeZone, now);
  if (preset === 't9' || preset === 't18') {
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60e3);
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(tomorrow);
    return parseScheduleInput(`${parts} ${preset === 't9' ? '09:00' : '18:00'}`, timeZone, now);
  }
  return null;
}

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
  await showScreen(ctx, renderPreview(draft, await selectedFor(ctx, contentId)));
}

async function createAndGenerate(ctx, input) {
  const userId = ctx.state.user.id;
  // Friendly guided button instead of a dead error when AI key isn't configured yet
  const aiSettings = await ai.getAiSettings(userId);
  if (!aiSettings) {
    return ctx.replyWithHTML(
      '🤖 <b>Connect your AI key first</b> so Lazity can write captions for you.',
      Markup.inlineKeyboard([[Markup.button.callback('🔑 Set Up AI Key', 'm:ai')]]),
    );
  }

  await ctx.sendChatAction('typing');
  const status = await ctx.reply('⏳ Writing platform captions…');
  try {
    const draft = await content.createContent({ userId, ...input });
    const withCaptions = await content.generateCaptions({ userId, contentId: draft.id });
    await sendPreview(ctx, withCaptions);
  } finally {
    await ctx.deleteMessage(status.message_id).catch(() => {});
  }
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
    userId: ctx.state.user.id,
    contentId,
    platforms,
    scheduledAt,
  });

  const when = scheduledAt
    ? `⏰ <b>Scheduled for ${esc(formatInZone(scheduledAt, config.TIMEZONE))}</b>`
    : '🚀 <b>Publishing Now</b>';

  const lines = [
    queued.length ? `${when}\n${queued.map((q) => `• ${platformTag(q.platform)}`).join('\n')}` : '⚠️ <b>Nothing was queued.</b>',
    ...skipped.map((s) => `• ${PLATFORM_LABELS[s.platform]} skipped — <i>${esc(s.reason)}</i>`),
  ];
  if (queued.length) lines.push("\n<i>I'll message you here as each platform finishes.</i>");

  const buttons = [
    [Markup.button.callback('📊 View Status', 'm:status'), Markup.button.callback('✍️ New Post', 'm:new')],
  ];
  if (!queued.length) {
    buttons.unshift([Markup.button.callback('🔗 Connect Accounts', 'm:acc'), Markup.button.callback('⬅️ Back to Draft', `c:back:${contentId}`)]);
  }
  buttons.push([Markup.button.callback('🏠 Home', 'm:home')]);

  await showScreen(ctx, { text: lines.join('\n'), keyboard: Markup.inlineKeyboard(buttons) });
}

export function registerContentHandlers(bot) {
  // ---------- Draft Inline Buttons ----------
  bot.action(/^c:(\w+):([^:]+)(?::(.+))?$/, async (ctx) => {
    const [, action, contentId, arg] = ctx.match;
    const userId = ctx.state.user.id;
    await ctx.answerCbQuery().catch(() => {});

    switch (action) {
      case 'view': {
        const draft = await content.getContent({ userId, contentId });
        const sel = await selectedFor(ctx, contentId);
        return showScreen(ctx, renderSingleCaption(draft, arg, sel.includes(arg)));
      }
      case 'tg1': {
        const sel = await selectedFor(ctx, contentId);
        ctx.session.selected[contentId] = sel.includes(arg) ? sel.filter((p) => p !== arg) : [...sel, arg];
        const draft = await content.getContent({ userId, contentId });
        return showScreen(ctx, renderSingleCaption(draft, arg, ctx.session.selected[contentId].includes(arg)));
      }
      case 'plat': {
        const sel = await selectedFor(ctx, contentId);
        return showScreen(ctx, {
          text: '🎯 <b>Select Target Platforms</b>\n\nTap platforms to toggle them on or off:',
          keyboard: platformToggleKeyboard(contentId, sel),
        });
      }
      case 'tg': {
        const sel = await selectedFor(ctx, contentId);
        ctx.session.selected[contentId] = sel.includes(arg) ? sel.filter((p) => p !== arg) : [...sel, arg];
        return ctx.editMessageReplyMarkup(platformToggleKeyboard(contentId, ctx.session.selected[contentId]).reply_markup).catch(() => {});
      }
      case 'back':
        ctx.session.pending = null;
        return refreshPreview(ctx, contentId);

      case 'ed': {
        const draft = await content.getContent({ userId, contentId });
        const current = draft.captions.find((c) => c.platform === arg)?.text ?? '';
        ctx.session.pending = { kind: 'edit', contentId, platform: arg };
        return ctx.replyWithHTML(
          `✏️ Send the new <b>${platformTag(arg)}</b> caption.\n\n<b>Current:</b>\n<code>${esc(current)}</code>`,
          Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', `c:back:${contentId}`)]]),
        );
      }

      case 'regen':
        return showScreen(ctx, renderRegenPicker(contentId));

      case 'rg': {
        if (arg === 'custom') {
          ctx.session.pending = { kind: 'regen', contentId };
          return showScreen(ctx, {
            text: '🔄 Type your rewrite instructions (e.g. <i>"mention the launch date and sound excited"</i>):',
            keyboard: Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', `c:back:${contentId}`)]]),
          });
        }
        await showScreen(ctx, { text: '⏳ Regenerating captions…', keyboard: Markup.inlineKeyboard([]) });
        await ctx.sendChatAction('typing');
        const draft = await content.generateCaptions({ userId, contentId, feedback: REGEN_PRESETS[arg] });
        return showScreen(ctx, renderPreview(draft, await selectedFor(ctx, contentId)));
      }

      case 'now':
        return handlePublish(ctx, contentId, null);

      case 'sch':
        return showScreen(ctx, renderSchedulePicker(contentId, config.TIMEZONE));

      case 'sc': {
        if (arg === 'custom') {
          ctx.session.pending = { kind: 'schedule', contentId };
          return showScreen(ctx, {
            text: `⏰ Send date/time (${esc(config.TIMEZONE)}):\nExamples: <code>2027-01-15 14:30</code>, <code>18:00</code>, <code>in 2h</code>`,
            keyboard: Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', `c:back:${contentId}`)]]),
          });
        }
        const when = resolveSchedulePreset(arg, config.TIMEZONE);
        if (!when) return showScreen(ctx, renderSchedulePicker(contentId, config.TIMEZONE));
        return handlePublish(ctx, contentId, when);
      }

      case 'cancel':
        await publishing.cancelContent({ userId, contentId });
        return showScreen(ctx, {
          text: '🗑 <b>Draft discarded.</b>',
          keyboard: Markup.inlineKeyboard([[Markup.button.callback('✍️ New Post', 'm:new'), Markup.button.callback('🏠 Home', 'm:home')]]),
        });

      default:
        return undefined;
    }
  });

  // ---------- Media ----------
  bot.on('photo', async (ctx) => {
    const photo = ctx.message.photo.at(-1);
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

  bot.on('document', async (ctx) => {
    const doc = ctx.message.document;
    const type = doc.mime_type?.startsWith('image/') ? 'IMAGE' : doc.mime_type?.startsWith('video/') ? 'VIDEO' : null;
    if (!type) return ctx.reply('I only handle images and videos.');
    const data = await downloadTelegramFile(ctx, doc);
    await createAndGenerate(ctx, { idea: ctx.message.caption, media: [{ type, mimeType: doc.mime_type, sizeBytes: doc.file_size, data }] });
  });

  // ---------- Text: menu wizard reply, draft prompt reply, or new post idea ----------
  bot.on('text', async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith('/')) {
      return ctx.reply('Unknown command. Tap /menu to open the dashboard.');
    }

    // 1. Menu setup wizards (AI key, custom model, account ID, style edit)
    if (await handleMenuPendingText(ctx, text)) return;

    const pending = ctx.session.pending;
    const userId = ctx.state.user.id;

    // 2. Draft prompt replies
    if (pending?.kind === 'edit') {
      await content.updateCaption({ userId, contentId: pending.contentId, platform: pending.platform, text });
      ctx.session.pending = null;
      const draft = await content.getContent({ userId, contentId: pending.contentId });
      const sel = await selectedFor(ctx, pending.contentId);
      const view = renderSingleCaption(draft, pending.platform, sel.includes(pending.platform));
      return ctx.replyWithHTML(`✅ Caption updated!\n\n${view.text}`, view.keyboard);
    }

    if (pending?.kind === 'regen') {
      ctx.session.pending = null;
      await ctx.sendChatAction('typing');
      const status = await ctx.reply('⏳ Regenerating captions…');
      try {
        const draft = await content.generateCaptions({
          userId,
          contentId: pending.contentId,
          feedback: text === '-' ? undefined : text,
        });
        await sendPreview(ctx, draft);
      } finally {
        await ctx.deleteMessage(status.message_id).catch(() => {});
      }
      return;
    }

    if (pending?.kind === 'schedule') {
      const when = parseScheduleInput(text, config.TIMEZONE);
      if (!when) {
        return ctx.replyWithHTML(
          '🤔 Couldn\'t read that time. Try <code>2027-01-15 14:30</code>, <code>18:00</code>, or <code>in 2h</code>.',
          cancelKeyboard('m:home'),
        );
      }
      ctx.session.pending = null;
      return handlePublish(ctx, pending.contentId, when);
    }

    // 3. New post idea
    return createAndGenerate(ctx, { idea: text });
  });
}
