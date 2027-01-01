import { Markup } from 'telegraf';
import { PLATFORMS, PLATFORM_LABELS } from '@lazity/core';

export const esc = (s = '') => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const STATUS_ICON = {
  DRAFT: '📝', AWAITING_APPROVAL: '👀', SCHEDULED: '⏰', PROCESSING: '⚙️', PUBLISHED: '✅', FAILED: '❌', CANCELLED: '🚫',
};
export const statusIcon = (s) => STATUS_ICON[s] ?? '•';

const PLATFORM_ICON = {
  INSTAGRAM: '📸', FACEBOOK: '📘', TIKTOK: '🎵', LINKEDIN: '💼', X: '𝕏',
};
export const platformTag = (p) => `${PLATFORM_ICON[p] ?? '•'} ${PLATFORM_LABELS[p]}`;

export const AI_MODELS = {
  gemini: ['gemini-3.5-flash-lite', 'gemini-3-flash', 'gemini-2.5-pro'],
  openai: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'],
  anthropic: ['claude-sonnet-4-5', 'claude-haiku-4-5'],
};

const cb = (action, contentId, arg) => ['c', action, contentId, arg].filter(Boolean).join(':');

// ── Shared keyboards ──────────────────────────────────────────────────────────

export const KB_LABELS = Object.freeze({
  NEW_POST: '✍️ New Post',
  STATUS: '📊 Status',
  ACCOUNTS: '🔗 Accounts',
  STYLE: '🎨 Style',
  AI: '🤖 AI Settings',
  HOME: '🏠 Home',
});

/** Persistent Telegram reply keyboard pinned at the bottom of the chat. */
export function mainReplyKeyboard() {
  return Markup.keyboard([
    [KB_LABELS.NEW_POST, KB_LABELS.STATUS],
    [KB_LABELS.ACCOUNTS, KB_LABELS.STYLE],
    [KB_LABELS.AI, KB_LABELS.HOME],
  ]).resize().persistent();
}

export function cancelKeyboard(backAction = 'm:home') {
  return Markup.inlineKeyboard([[Markup.button.callback('❌ Cancel', `m:cancel:${backAction}`)]]);
}

// ── Home Dashboard ────────────────────────────────────────────────────────────

export function renderHome({ aiSettings, accountList, stylePrefs }) {
  const aiLine = aiSettings
    ? `✅ <b>AI:</b> ${esc(aiSettings.label)} · <code>${esc(aiSettings.model)}</code>`
    : '⚠️ <b>AI:</b> Not connected — tap <b>AI Settings</b>';

  const accLine = accountList.length
    ? `✅ <b>Accounts:</b> ${accountList.map((a) => PLATFORM_LABELS[a.platform]).join(', ')}`
    : '⚠️ <b>Accounts:</b> None yet — tap <b>Accounts</b>';

  const styleLine = `🎨 <b>Tone:</b> ${esc(stylePrefs.tone)}`;

  const text = [
    '⚡ <b>Lazity Studio</b>',
    '<i>Create once. Let AI handle the rest.</i>',
    '',
    aiLine,
    accLine,
    styleLine,
    '',
    '👇 Send any <b>text idea</b>, <b>photo</b>, or <b>video</b> anytime, or pick an option:',
  ].join('\n');

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('✍️ New Post', 'm:new')],
    [Markup.button.callback('🤖 AI Settings', 'm:ai'), Markup.button.callback('🔗 Accounts', 'm:acc')],
    [Markup.button.callback('🎨 Writing Style', 'm:style'), Markup.button.callback('📊 Post Status', 'm:status')],
  ]);

  return { text, keyboard };
}

// ── AI Settings ───────────────────────────────────────────────────────────────

export function renderAiMenu(aiSettings) {
  const status = aiSettings
    ? `✅ <b>Connected:</b> ${esc(aiSettings.label)}\n🧠 <b>Model:</b> <code>${esc(aiSettings.model)}</code>\n🔑 <b>Key:</b> ${esc(aiSettings.keyHint)}`
    : '⚠️ <b>No AI key connected yet.</b>\nPick your AI provider below and paste your API key (your message is deleted automatically).';

  const text = `🤖 <b>AI Settings (BYOK)</b>\n\n${status}`;

  const rows = [
    [
      Markup.button.callback('⚡ Gemini', 'm:ai:pick:gemini'),
      Markup.button.callback('🧠 OpenAI', 'm:ai:pick:openai'),
      Markup.button.callback('✨ Claude', 'm:ai:pick:anthropic'),
    ],
  ];
  if (aiSettings) {
    rows.push([
      Markup.button.callback('🔧 Switch Model', 'm:ai:models'),
      Markup.button.callback('🗑 Remove Key', 'm:ai:remove'),
    ]);
  }
  rows.push([Markup.button.callback('⬅️ Home', 'm:home')]);

  return { text, keyboard: Markup.inlineKeyboard(rows) };
}

export function renderModelPicker(aiSettings) {
  const presets = AI_MODELS[aiSettings.provider] ?? [];
  const rows = presets.map((m) => [
    Markup.button.callback(`${aiSettings.model === m ? '✅ ' : ''}${m}`, `m:ai:model:${m}`),
  ]);
  rows.push([Markup.button.callback('⌨️ Type custom model', 'm:ai:modelcustom')]);
  rows.push([Markup.button.callback('⬅️ Back', 'm:ai')]);

  const text = `🔧 <b>Choose ${esc(aiSettings.label)} Model</b>\nCurrent: <code>${esc(aiSettings.model)}</code>`;
  return { text, keyboard: Markup.inlineKeyboard(rows) };
}

// ── Social Accounts ───────────────────────────────────────────────────────────

export function renderAccountsMenu(accountList, hasBufferKey) {
  const body = accountList.length
    ? accountList
        .map((a) => `• ${platformTag(a.platform)} via <b>${esc(a.provider)}</b>${a.displayName ? ` — ${esc(a.displayName)}` : ''}\n   <code>${esc(a.providerAccountId)}</code>`)
        .join('\n')
    : 'No social accounts connected yet.\n\nTap <b>Sync from Buffer</b> to import your Instagram, Facebook, or TikTok channels automatically, or connect manually.';

  const text = `🔗 <b>Connected Social Accounts</b>\n\n${body}`;
  const rows = [];
  if (hasBufferKey) rows.push([Markup.button.callback('🔄 Sync Channels from Buffer', 'm:acc:sync')]);
  rows.push([
    Markup.button.callback('➕ Connect Manually', 'm:acc:add'),
    ...(accountList.length ? [Markup.button.callback('🗑 Disconnect', 'm:acc:rm')] : []),
  ]);
  rows.push([Markup.button.callback('⬅️ Home', 'm:home')]);

  return { text, keyboard: Markup.inlineKeyboard(rows) };
}

export function renderAddAccountPlatforms() {
  const rows = PLATFORMS.map((p) => [Markup.button.callback(platformTag(p), `m:acc:plat:${p}`)]);
  rows.push([Markup.button.callback('⬅️ Back', 'm:acc')]);
  return {
    text: '➕ <b>Connect a Social Account</b>\n\nWhich platform?',
    keyboard: Markup.inlineKeyboard(rows),
  };
}

export function renderAddAccountProviders(platform) {
  const text = `➕ <b>Connect ${platformTag(platform)}</b>\n\nWhich publishing provider holds this account?`;
  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('Buffer', `m:acc:prov:${platform}:buffer`),
      Markup.button.callback('Zernio', `m:acc:prov:${platform}:zernio`),
    ],
    [Markup.button.callback('⬅️ Back', 'm:acc:add')],
  ]);
  return { text, keyboard };
}

export function renderDisconnectPicker(accountList) {
  const rows = accountList.map((a) => [
    Markup.button.callback(`🗑 ${PLATFORM_LABELS[a.platform]} (${a.displayName || a.provider})`, `m:acc:del:${a.id}`),
  ]);
  rows.push([Markup.button.callback('⬅️ Back', 'm:acc')]);
  return {
    text: '🗑 <b>Disconnect Account</b>\n\nTap an account to disconnect it:',
    keyboard: Markup.inlineKeyboard(rows),
  };
}

// ── Writing Style ─────────────────────────────────────────────────────────────

export function renderStyleMenu(s) {
  const pi = Object.entries(s.platformInstructions ?? {});
  const piText = pi.length
    ? pi.map(([p, v]) => `   • ${PLATFORM_LABELS[p] ?? p}: ${esc(v)}`).join('\n')
    : '   <i>None</i>';

  const text = [
    '🎨 <b>Your Writing Style</b>',
    '',
    `<b>Tone:</b> ${esc(s.tone)}`,
    `<b>Language:</b> ${esc(s.language)}`,
    `<b>Emojis:</b> ${esc(s.emojiUsage)}`,
    `<b>Hashtags:</b> ${esc(s.hashtagPreference)}`,
    `<b>Length:</b> ${esc(s.captionLength)}`,
    `<b>Avoid:</b> ${esc(s.avoidWords.join(', ') || 'None')}`,
    `<b>Examples saved:</b> ${s.examples.length}/10`,
    `<b>Platform rules:</b>\n${piText}`,
    '',
    'Tap any setting to update it:',
  ].join('\n');

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('🗣 Tone', 'm:st:f:tone'), Markup.button.callback('🌍 Language', 'm:st:f:language')],
    [Markup.button.callback('😀 Emojis', 'm:st:f:emojiUsage'), Markup.button.callback('#️⃣ Hashtags', 'm:st:f:hashtagPreference')],
    [Markup.button.callback('📏 Length', 'm:st:f:captionLength'), Markup.button.callback('🚫 Avoid Words', 'm:st:f:avoidWords')],
    [Markup.button.callback('📝 + Add Example', 'm:st:f:examples'), Markup.button.callback('🎯 Platform Rules', 'm:st:plat')],
    [Markup.button.callback('⬅️ Home', 'm:home')],
  ]);

  return { text, keyboard };
}

export function renderStylePresets(field) {
  if (field === 'emojiUsage') {
    return {
      text: '😀 <b>Emoji Usage</b>\nPick a preset or type your own rule:',
      keyboard: Markup.inlineKeyboard([
        [Markup.button.callback('None', 'm:st:set:emojiUsage:none'), Markup.button.callback('Minimal', 'm:st:set:emojiUsage:minimal (1-2 max)')],
        [Markup.button.callback('Moderate', 'm:st:set:emojiUsage:moderate'), Markup.button.callback('Expressive', 'm:st:set:emojiUsage:expressive')],
        [Markup.button.callback('⬅️ Back', 'm:style')],
      ]),
    };
  }
  if (field === 'captionLength') {
    return {
      text: '📏 <b>Caption Length</b>\nPick a preset or type your own rule:',
      keyboard: Markup.inlineKeyboard([
        [Markup.button.callback('Short & punchy', 'm:st:set:captionLength:short and punchy')],
        [Markup.button.callback('Medium', 'm:st:set:captionLength:medium')],
        [Markup.button.callback('Long / storytelling', 'm:st:set:captionLength:long storytelling')],
        [Markup.button.callback('⬅️ Back', 'm:style')],
      ]),
    };
  }
  return null;
}

// ── Draft Preview, Full Caption View, Regen & Schedule ───────────────────────

/** Main draft card: compact overview + inspect/edit/toggle/regen/publish/schedule buttons. */
export function renderPreview(content, selected) {
  const perCaption = Math.floor(2800 / Math.max(content.captions.length, 1));
  const blocks = content.captions.map((c) => {
    const snippet = c.text.length > perCaption ? c.text.slice(0, perCaption) + '…' : c.text;
    const mark = selected.includes(c.platform) ? '☑️' : '⬜';
    return `${mark} <b>${platformTag(c.platform)}</b>${c.edited ? ' <i>(edited)</i>' : ''}\n${esc(snippet)}`;
  });

  const selectedNames = selected.length
    ? selected.map((p) => PLATFORM_LABELS[p]).join(', ')
    : '<i>None selected</i>';

  const text = [
    `✨ <b>Draft Ready</b> · ${content.media.length ? `🖼 ${content.media.length} media` : '📝 text only'}`,
    `🎯 <b>Publishing to:</b> ${selectedNames}`,
    '',
    ...blocks.map((b) => `${b}\n`),
  ].join('\n').trim();

  const id = content.id;

  // One-tap buttons to view/edit each platform's full caption
  const inspectButtons = content.captions.map((c) =>
    Markup.button.callback(`${selected.includes(c.platform) ? '☑️' : '⬜'} ${PLATFORM_LABELS[c.platform]}`, cb('view', id, c.platform)),
  );
  const inspectRows = [];
  for (let i = 0; i < inspectButtons.length; i += 3) inspectRows.push(inspectButtons.slice(i, i + 3));

  const keyboard = Markup.inlineKeyboard([
    ...inspectRows,
    [Markup.button.callback('🎯 Platforms', cb('plat', id)), Markup.button.callback('🔄 Regenerate', cb('regen', id))],
    [Markup.button.callback('🚀 Publish Now', cb('now', id)), Markup.button.callback('⏰ Schedule', cb('sch', id))],
    [Markup.button.callback('🗑 Discard', cb('cancel', id)), Markup.button.callback('🏠 Home', 'm:home')],
  ]);

  return { text, keyboard };
}

/** Full untruncated view of a single platform's caption with quick toggle + edit buttons. */
export function renderSingleCaption(content, platform, isSelected) {
  const cap = content.captions.find((c) => c.platform === platform);
  const len = cap?.text?.length ?? 0;
  const text = [
    `${platformTag(platform)} ${cap?.edited ? '<i>(edited)</i>' : ''} · <code>${len} chars</code>`,
    `Target: ${isSelected ? '☑️ Selected for publishing' : '⬜ Not selected'}`,
    '',
    esc(cap?.text ?? '(empty)'),
  ].join('\n');

  const id = content.id;
  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback('✏️ Edit Caption', cb('ed', id, platform)),
      Markup.button.callback(isSelected ? '⬜ Deselect' : '☑️ Select', cb('tg1', id, platform)),
    ],
    [Markup.button.callback('⬅️ All Captions', cb('back', id))],
  ]);
  return { text, keyboard };
}

export function platformToggleKeyboard(contentId, selected) {
  const rows = PLATFORMS.map((p) => [
    Markup.button.callback(`${selected.includes(p) ? '☑️' : '⬜'} ${platformTag(p)}`, cb('tg', contentId, p)),
  ]);
  rows.push([Markup.button.callback('✅ Done', cb('back', contentId))]);
  return Markup.inlineKeyboard(rows);
}

export function renderRegenPicker(contentId) {
  const text = '🔄 <b>Regenerate Captions</b>\n\nPick a quick direction or type custom feedback:';
  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('✂️ Shorter', cb('rg', contentId, 'short')), Markup.button.callback('🔥 Punchier', cb('rg', contentId, 'punchy'))],
    [Markup.button.callback('💼 More Pro', cb('rg', contentId, 'pro')), Markup.button.callback('😄 More Casual', cb('rg', contentId, 'casual'))],
    [Markup.button.callback('🎲 Fresh Try', cb('rg', contentId, 'fresh')), Markup.button.callback('⌨️ Custom', cb('rg', contentId, 'custom'))],
    [Markup.button.callback('⬅️ Back', cb('back', contentId))],
  ]);
  return { text, keyboard };
}

export function renderSchedulePicker(contentId, timeZone) {
  const text = `⏰ <b>Schedule Post</b> (${esc(timeZone)})\n\nPick a quick slot or enter a custom date/time:`;
  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('In 30 min', cb('sc', contentId, '30m')), Markup.button.callback('In 1 hour', cb('sc', contentId, '1h')), Markup.button.callback('In 3 hours', cb('sc', contentId, '3h'))],
    [Markup.button.callback('Today 18:00', cb('sc', contentId, '18')), Markup.button.callback('Tomorrow 09:00', cb('sc', contentId, 't9')), Markup.button.callback('Tomorrow 18:00', cb('sc', contentId, 't18'))],
    [Markup.button.callback('⌨️ Custom Date / Time', cb('sc', contentId, 'custom'))],
    [Markup.button.callback('⬅️ Back', cb('back', contentId))],
  ]);
  return { text, keyboard };
}

// ── Status Screen ─────────────────────────────────────────────────────────────

export function renderStatusScreen(items) {
  const body = items.length
    ? items.map(renderStatusLine).join('\n\n')
    : 'No posts yet. Send an idea, photo, or video to create your first draft!';
  const text = `📊 <b>Recent Posts</b>\n\n${body}`;
  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback('🔄 Refresh', 'm:status'), Markup.button.callback('✍️ New Post', 'm:new')],
    [Markup.button.callback('⬅️ Home', 'm:home')],
  ]);
  return { text, keyboard };
}

export function renderStatusLine(content) {
  const title = esc((content.idea ?? 'Media post').slice(0, 50));
  const jobs = content.jobs.length
    ? content.jobs.map((j) => `   ${statusIcon(j.status)} ${PLATFORM_LABELS[j.platform]}${j.lastError ? ` — <i>${esc(j.lastError.slice(0, 80))}</i>` : ''}`).join('\n')
    : '   <i>Draft — not published yet</i>';
  return `${statusIcon(content.status)} <b>${title}</b> · <code>${content.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</code>\n${jobs}`;
}
