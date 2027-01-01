import { config } from '@lazity/config';
import { accounts, ai, content, providers, style, PLATFORMS, PLATFORM_LABELS } from '@lazity/core';
import {
  esc,
  KB_LABELS,
  cancelKeyboard,
  renderHome,
  renderAiMenu,
  renderModelPicker,
  renderAccountsMenu,
  renderAddAccountPlatforms,
  renderAddAccountProviders,
  renderDisconnectPicker,
  renderStyleMenu,
  renderStylePresets,
  renderStatusScreen,
  platformTag,
} from '../views.js';
import { Markup } from 'telegraf';

const PROVIDER_LABELS = { gemini: 'Gemini', openai: 'OpenAI', anthropic: 'Claude' };

const STYLE_PROMPTS = {
  tone: '🗣 Send your preferred <b>tone</b> (e.g. <i>witty, direct, builder vibe</i>):',
  language: '🌍 Send your preferred <b>language</b> (e.g. <i>English</i>, <i>Nigerian Pidgin + English</i>):',
  emojiUsage: '😀 Send your <b>emoji usage</b> preference:',
  hashtagPreference: '#️⃣ Send your <b>hashtag preference</b> (e.g. <i>3-5 relevant hashtags on Instagram, none on X</i>):',
  captionLength: '📏 Send your preferred <b>caption length</b>:',
  avoidWords: '🚫 Send comma-separated <b>words or phrases to avoid</b> (e.g. <i>delve, game-changer, leverage</i>):',
  examples: '📝 Paste a <b>real post you wrote</b> so Lazity can match your voice:',
};

/** Edit current message if triggered by an inline button; otherwise send a new message. */
export async function showScreen(ctx, { text, keyboard }) {
  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', ...keyboard });
      return;
    } catch (err) {
      // Telegram throws "message is not modified" if content didn't change — ignore it.
      if (String(err.message).includes('message is not modified')) return;
    }
  }
  await ctx.replyWithHTML(text, keyboard);
}

export async function showHome(ctx) {
  const userId = ctx.state.user.id;
  const [aiSettings, allAccounts, stylePrefs] = await Promise.all([
    ai.getAiSettings(userId),
    accounts.listAccounts(userId),
    style.getStyle(userId),
  ]);
  await showScreen(ctx, renderHome({ aiSettings, accountList: allAccounts.filter((a) => a.active), stylePrefs }));
}

export async function showAiMenu(ctx) {
  const aiSettings = await ai.getAiSettings(ctx.state.user.id);
  await showScreen(ctx, renderAiMenu(aiSettings));
}

export async function showAccountsMenu(ctx) {
  const active = (await accounts.listAccounts(ctx.state.user.id)).filter((a) => a.active);
  await showScreen(ctx, renderAccountsMenu(active, Boolean(config.BUFFER_API_KEY)));
}

export async function showStyleMenu(ctx) {
  const s = await style.getStyle(ctx.state.user.id);
  await showScreen(ctx, renderStyleMenu(s));
}

export async function showStatusScreen(ctx) {
  const items = await content.listRecentContent({ userId: ctx.state.user.id, limit: 5 });
  await showScreen(ctx, renderStatusScreen(items));
}

export async function showNewPostPrompt(ctx) {
  ctx.session.pending = null;
  const aiSettings = await ai.getAiSettings(ctx.state.user.id);
  if (!aiSettings) {
    return showScreen(ctx, {
      text: '⚠️ <b>Set up your AI key first</b> so Lazity can generate captions for your post.',
      keyboard: Markup.inlineKeyboard([
        [Markup.button.callback('🤖 Set Up AI Key', 'm:ai')],
        [Markup.button.callback('⬅️ Home', 'm:home')],
      ]),
    });
  }
  return showScreen(ctx, {
    text: '✍️ <b>Create a New Post</b>\n\nJust send me:\n• A <b>text idea</b>\n• A <b>photo</b> (with optional caption)\n• A <b>video</b> (with optional caption)\n\nI\'ll generate tailored captions for every platform.',
    keyboard: Markup.inlineKeyboard([[Markup.button.callback('⬅️ Home', 'm:home')]]),
  });
}

export function registerMenuHandlers(bot) {
  // ── Persistent Bottom Reply Keyboard ────────────────────────────────────────
  bot.hears(KB_LABELS.HOME, (ctx) => { ctx.session.pending = null; return showHome(ctx); });
  bot.hears(KB_LABELS.NEW_POST, (ctx) => showNewPostPrompt(ctx));
  bot.hears(KB_LABELS.STATUS, (ctx) => { ctx.session.pending = null; return showStatusScreen(ctx); });
  bot.hears(KB_LABELS.ACCOUNTS, (ctx) => { ctx.session.pending = null; return showAccountsMenu(ctx); });
  bot.hears(KB_LABELS.STYLE, (ctx) => { ctx.session.pending = null; return showStyleMenu(ctx); });
  bot.hears(KB_LABELS.AI, (ctx) => { ctx.session.pending = null; return showAiMenu(ctx); });

  // ── Home & Navigation ───────────────────────────────────────────────────────
  bot.action('m:home', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = null;
    await showHome(ctx);
  });

  bot.action(/^m:cancel:(.+)$/, async (ctx) => {
    await ctx.answerCbQuery('Cancelled').catch(() => {});
    ctx.session.pending = null;
    const target = ctx.match[1];
    if (target === 'm:ai') return showAiMenu(ctx);
    if (target === 'm:acc') return showAccountsMenu(ctx);
    if (target === 'm:style') return showStyleMenu(ctx);
    return showHome(ctx);
  });

  bot.action('m:new', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return showNewPostPrompt(ctx);
  });

  bot.action('m:status', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await showStatusScreen(ctx);
  });

  // ── AI Wizard ───────────────────────────────────────────────────────────────
  bot.action('m:ai', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = null;
    await showAiMenu(ctx);
  });

  bot.action(/^m:ai:pick:(gemini|openai|anthropic)$/, async (ctx) => {
    const provider = ctx.match[1];
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = { kind: 'ai-key', provider };
    const hint = provider === 'gemini'
      ? 'Get a free key at <code>aistudio.google.com/apikey</code>'
      : provider === 'openai'
        ? 'Get your key at <code>platform.openai.com/api-keys</code>'
        : 'Get your key at <code>console.anthropic.com</code>';
    await showScreen(ctx, {
      text: `🔑 <b>Connect ${PROVIDER_LABELS[provider]}</b>\n\nPaste your API key below (just the key — no command needed).\n${hint}\n\n<i>I'll delete your message immediately after saving.</i>`,
      keyboard: cancelKeyboard('m:ai'),
    });
  });

  bot.action('m:ai:models', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const aiSettings = await ai.getAiSettings(ctx.state.user.id);
    if (!aiSettings) return showAiMenu(ctx);
    await showScreen(ctx, renderModelPicker(aiSettings));
  });

  bot.action(/^m:ai:model:(.+)$/, async (ctx) => {
    const model = ctx.match[1];
    await ai.setAiModel(ctx.state.user.id, model);
    await ctx.answerCbQuery(`Switched to ${model}`).catch(() => {});
    await showAiMenu(ctx);
  });

  bot.action('m:ai:modelcustom', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = { kind: 'ai-model' };
    await showScreen(ctx, {
      text: '🔧 Send the exact <b>model name</b> you want to use (e.g. <code>gemini-2.5-pro</code>):',
      keyboard: cancelKeyboard('m:ai'),
    });
  });

  bot.action('m:ai:remove', async (ctx) => {
    await ai.removeAiKey(ctx.state.user.id);
    await ctx.answerCbQuery('AI key removed').catch(() => {});
    await showAiMenu(ctx);
  });

  // ── Accounts + One-Click Buffer Sync ────────────────────────────────────────
  bot.action('m:acc', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = null;
    await showAccountsMenu(ctx);
  });

  bot.action('m:acc:sync', async (ctx) => {
    await ctx.answerCbQuery('Fetching Buffer channels…').catch(() => {});
    const buffer = providers.getProvider('buffer');
    const channels = await buffer.listChannels();
    if (!channels.length) {
      return showScreen(ctx, {
        text: '⚠️ No channels found in your Buffer account.\nConnect a social profile in Buffer first, then try again.',
        keyboard: Markup.inlineKeyboard([[Markup.button.callback('⬅️ Back', 'm:acc')]]),
      });
    }
    const connected = [];
    for (const ch of channels) {
      await accounts.addAccount(ctx.state.user.id, ch);
      connected.push(`✅ ${platformTag(ch.platform)} — ${esc(ch.displayName)}`);
    }
    await showScreen(ctx, {
      text: `🔄 <b>Synced ${connected.length} Buffer Channel${connected.length === 1 ? '' : 's'}!</b>\n\n${connected.join('\n')}`,
      keyboard: Markup.inlineKeyboard([
        [Markup.button.callback('✍️ Create a Post', 'm:new')],
        [Markup.button.callback('🔗 View Accounts', 'm:acc'), Markup.button.callback('🏠 Home', 'm:home')],
      ]),
    });
  });

  bot.action('m:acc:add', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await showScreen(ctx, renderAddAccountPlatforms());
  });

  bot.action(/^m:acc:plat:(\w+)$/, async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    await showScreen(ctx, renderAddAccountProviders(ctx.match[1]));
  });

  bot.action(/^m:acc:prov:(\w+):(\w+)$/, async (ctx) => {
    const [, platform, provider] = ctx.match;
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = { kind: 'account-id', platform, provider };
    await showScreen(ctx, {
      text: `🔗 <b>Connect ${platformTag(platform)} via ${esc(provider)}</b>\n\nPaste your <b>${esc(provider)} account/channel ID</b> below:`,
      keyboard: cancelKeyboard('m:acc'),
    });
  });

  bot.action('m:acc:rm', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const active = (await accounts.listAccounts(ctx.state.user.id)).filter((a) => a.active);
    if (!active.length) return showAccountsMenu(ctx);
    await showScreen(ctx, renderDisconnectPicker(active));
  });

  bot.action(/^m:acc:del:(.+)$/, async (ctx) => {
    await accounts.removeAccount(ctx.state.user.id, ctx.match[1]);
    await ctx.answerCbQuery('Disconnected').catch(() => {});
    await showAccountsMenu(ctx);
  });

  // ── Writing Style Wizard ────────────────────────────────────────────────────
  bot.action('m:style', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = null;
    await showStyleMenu(ctx);
  });

  bot.action(/^m:st:f:(\w+)$/, async (ctx) => {
    const field = ctx.match[1];
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = { kind: 'style-field', field };
    const presetView = renderStylePresets(field);
    if (presetView) return showScreen(ctx, presetView);
    return showScreen(ctx, { text: STYLE_PROMPTS[field] ?? `Send new value for ${esc(field)}:`, keyboard: cancelKeyboard('m:style') });
  });

  bot.action(/^m:st:set:(\w+):(.+)$/, async (ctx) => {
    const [, field, value] = ctx.match;
    await style.updateStyle(ctx.state.user.id, { [field]: value });
    ctx.session.pending = null;
    await ctx.answerCbQuery('Updated!').catch(() => {});
    await showStyleMenu(ctx);
  });

  bot.action('m:st:plat', async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    const rows = PLATFORMS.map((p) => [Markup.button.callback(platformTag(p), `m:st:p:${p}`)]);
    rows.push([Markup.button.callback('⬅️ Back', 'm:style')]);
    await showScreen(ctx, {
      text: '🎯 <b>Platform-Specific Instruction</b>\n\nPick a platform to customize how Lazity writes for it:',
      keyboard: Markup.inlineKeyboard(rows),
    });
  });

  bot.action(/^m:st:p:(\w+)$/, async (ctx) => {
    const platform = ctx.match[1];
    await ctx.answerCbQuery().catch(() => {});
    ctx.session.pending = { kind: 'style-platform', platform };
    await showScreen(ctx, {
      text: `🎯 Send extra writing instructions for <b>${platformTag(platform)}</b> (e.g. <i>no hashtags, keep under 3 lines</i>):`,
      keyboard: cancelKeyboard('m:style'),
    });
  });
}

/**
 * Handle text replies for menu wizards (AI key paste, custom model, account ID, style edits).
 * Returns `true` if handled.
 */
export async function handleMenuPendingText(ctx, text) {
  const pending = ctx.session.pending;
  if (!pending) return false;
  const userId = ctx.state.user.id;

  if (pending.kind === 'ai-key') {
    await ctx.deleteMessage().catch(() => {});
    await ctx.sendChatAction('typing');
    const saved = await ai.setAiKey(userId, { provider: pending.provider, apiKey: text.trim() });
    ctx.session.pending = null;
    await ctx.replyWithHTML(
      `🔐 <b>Key verified &amp; saved (encrypted)!</b>\n${esc(saved.label)} · <code>${esc(saved.model)}</code> · ${esc(saved.keyHint)}\n\n<i>Your message was deleted so the key isn't left in chat.</i>`,
      Markup.inlineKeyboard([
        [Markup.button.callback('✍️ Create First Post', 'm:new'), Markup.button.callback('🔗 Connect Accounts', 'm:acc')],
        [Markup.button.callback('🏠 Home', 'm:home')],
      ]),
    );
    return true;
  }

  if (pending.kind === 'ai-model') {
    const saved = await ai.setAiModel(userId, text.trim());
    ctx.session.pending = null;
    await ctx.replyWithHTML(`✅ Switched model to <code>${esc(saved.model)}</code>.`);
    await showAiMenu(ctx);
    return true;
  }

  if (pending.kind === 'account-id') {
    const acc = await accounts.addAccount(userId, {
      platform: pending.platform,
      provider: pending.provider,
      providerAccountId: text.trim(),
    });
    ctx.session.pending = null;
    await ctx.replyWithHTML(`✅ Connected <b>${platformTag(acc.platform)}</b> via ${esc(acc.provider)}.`);
    await showAccountsMenu(ctx);
    return true;
  }

  if (pending.kind === 'style-field') {
    if (pending.field === 'examples') {
      const s = await style.getStyle(userId);
      await style.updateStyle(userId, { examples: [...s.examples, text.trim()].slice(-10) });
    } else {
      await style.updateStyle(userId, { [pending.field]: text.trim() });
    }
    ctx.session.pending = null;
    await showStyleMenu(ctx);
    return true;
  }

  if (pending.kind === 'style-platform') {
    const s = await style.getStyle(userId);
    await style.updateStyle(userId, {
      platformInstructions: { ...s.platformInstructions, [pending.platform]: text.trim() },
    });
    ctx.session.pending = null;
    await showStyleMenu(ctx);
    return true;
  }

  return false;
}
