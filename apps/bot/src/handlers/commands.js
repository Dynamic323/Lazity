import { accounts, ai, aiProviders, style, PLATFORM_LABELS } from '@lazity/core';
import { esc, mainReplyKeyboard } from '../views.js';
import { showHome, showAiMenu, showAccountsMenu, showStyleMenu, showStatusScreen } from './menus.js';

const argsOf = (ctx) => ctx.message.text.split(' ').slice(1);

async function openDashboardWithKeyboard(ctx) {
  ctx.session.pending = null;
  await ctx.reply('⚡ Lazity controls pinned below.', mainReplyKeyboard());
  return showHome(ctx);
}

export function registerCommands(bot) {
  bot.start(openDashboardWithKeyboard);
  bot.command('menu', openDashboardWithKeyboard);
  bot.help(openDashboardWithKeyboard);

  bot.command('cancel', async (ctx) => {
    ctx.session.pending = null;
    await showHome(ctx);
  });

  bot.command('ai', (ctx) => showAiMenu(ctx));
  bot.command('status', (ctx) => showStatusScreen(ctx));
  bot.command('style', (ctx) => showStyleMenu(ctx));
  bot.command('accounts', (ctx) => showAccountsMenu(ctx));

  // Power-user slash shortcuts (still supported alongside the button wizards)
  bot.command('setai', async (ctx) => {
    const [provider, apiKey, model] = argsOf(ctx);
    await ctx.deleteMessage().catch(() => {});
    if (!provider || !apiKey) {
      const list = aiProviders.listAiProviders().map((p) => `${p.name} (${p.defaultModel})`).join('\n• ');
      await ctx.reply(`Tip: tap /ai to connect with buttons, or run:\n/setai <provider> <apiKey> [model]\n\nProviders:\n• ${list}`);
      return showAiMenu(ctx);
    }
    await ctx.sendChatAction('typing');
    const s = await ai.setAiKey(ctx.state.user.id, { provider, apiKey, model });
    await ctx.replyWithHTML(`🔐 Key verified &amp; saved (encrypted).\n<b>${esc(s.label)}</b> · <code>${esc(s.model)}</code> · ${esc(s.keyHint)}\n\n<i>Your message was deleted from chat.</i>`);
    return showHome(ctx);
  });

  bot.command('aimodel', async (ctx) => {
    const [model] = argsOf(ctx);
    if (!model) return showAiMenu(ctx);
    const s = await ai.setAiModel(ctx.state.user.id, model);
    await ctx.replyWithHTML(`✅ Now using <code>${esc(s.model)}</code>.`);
  });

  bot.command('removeai', async (ctx) => {
    await ai.removeAiKey(ctx.state.user.id);
    await ctx.reply('🗑 AI key removed.');
    return showAiMenu(ctx);
  });

  bot.command('setstyle', async (ctx) => {
    const [field, ...rest] = argsOf(ctx);
    const value = rest.join(' ');
    if (!field || !value) return showStyleMenu(ctx);
    const userId = ctx.state.user.id;

    const platform = field.toUpperCase();
    if (PLATFORM_LABELS[platform]) {
      const current = await style.getStyle(userId);
      await style.updateStyle(userId, { platformInstructions: { ...current.platformInstructions, [platform]: value } });
    } else {
      await style.updateStyle(userId, { [field]: value });
    }
    await ctx.reply(`✅ Updated ${field}.`);
    return showStyleMenu(ctx);
  });

  bot.command('addexample', async (ctx) => {
    const text = argsOf(ctx).join(' ').trim();
    if (!text) return showStyleMenu(ctx);
    const s = await style.getStyle(ctx.state.user.id);
    await style.updateStyle(ctx.state.user.id, { examples: [...s.examples, text].slice(-10) });
    await ctx.reply(`✅ Example saved (${Math.min(s.examples.length + 1, 10)}/10).`);
  });

  bot.command('addaccount', async (ctx) => {
    const [platform, providerAccountId, provider, ...name] = argsOf(ctx);
    if (!platform || !providerAccountId) return showAccountsMenu(ctx);
    const acc = await accounts.addAccount(ctx.state.user.id, {
      platform,
      providerAccountId,
      provider: provider?.toLowerCase(),
      displayName: name.join(' ') || undefined,
    });
    await ctx.reply(`✅ ${PLATFORM_LABELS[acc.platform]} connected via ${acc.provider}.`);
    return showAccountsMenu(ctx);
  });
}
