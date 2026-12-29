import { Markup } from 'telegraf';
import { PLATFORMS, PLATFORM_LABELS } from '@lazity/core';

export const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const STATUS_ICON = {
  DRAFT: '📝', AWAITING_APPROVAL: '👀', SCHEDULED: '⏰', PROCESSING: '⚙️', PUBLISHED: '✅', FAILED: '❌', CANCELLED: '🚫',
};
export const statusIcon = (s) => STATUS_ICON[s] ?? '•';

const cb = (action, contentId, arg) => ['c', action, contentId, arg].filter(Boolean).join(':');

/** Preview message: all captions + action buttons. Kept under Telegram's 4096-char limit. */
export function renderPreview(content, selected) {
  const perCaption = Math.floor(3200 / Math.max(content.captions.length, 1));
  const blocks = content.captions.map((c) => {
    const text = c.text.length > perCaption ? c.text.slice(0, perCaption) + '…' : c.text;
    const mark = selected.includes(c.platform) ? '☑️' : '⬜';
    return `${mark} <b>${PLATFORM_LABELS[c.platform]}</b>${c.edited ? ' <i>(edited)</i>' : ''}\n${esc(text)}`;
  });

  const text = `<b>Draft</b> · ${content.media.length ? `${content.media.length} media` : 'text only'}\n\n${blocks.join('\n\n')}`;
  const id = content.id;
  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('✏️ Edit', cb('edit', id)), Markup.button.callback('🔄 Regenerate', cb('regen', id))],
    [Markup.button.callback('🎯 Platforms', cb('plat', id))],
    [Markup.button.callback('🚀 Publish now', cb('now', id)), Markup.button.callback('⏰ Schedule', cb('sch', id))],
    [Markup.button.callback('🗑 Discard', cb('cancel', id))],
  ]);
  return { text, keyboard };
}

export function platformToggleKeyboard(contentId, selected) {
  const rows = PLATFORMS.map((p) => [
    Markup.button.callback(`${selected.includes(p) ? '☑️' : '⬜'} ${PLATFORM_LABELS[p]}`, cb('tg', contentId, p)),
  ]);
  rows.push([Markup.button.callback('⬅️ Done', cb('back', contentId))]);
  return Markup.inlineKeyboard(rows);
}

export function editPickerKeyboard(content) {
  const rows = content.captions.map((c) => [Markup.button.callback(`✏️ ${PLATFORM_LABELS[c.platform]}`, cb('ed', content.id, c.platform))]);
  rows.push([Markup.button.callback('⬅️ Back', cb('back', content.id))]);
  return Markup.inlineKeyboard(rows);
}

export function renderStatusLine(content) {
  const title = esc((content.idea ?? 'Media post').slice(0, 50));
  const jobs = content.jobs.length
    ? content.jobs.map((j) => `   ${statusIcon(j.status)} ${PLATFORM_LABELS[j.platform]}${j.lastError ? ` — <i>${esc(j.lastError.slice(0, 80))}</i>` : ''}`).join('\n')
    : '   (not published yet)';
  return `${statusIcon(content.status)} <b>${title}</b> <code>${content.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</code>\n${jobs}`;
}
