import { accounts, ai, aiProviders, content, style, PLATFORM_LABELS, DEFAULT_PROVIDER } from '@lazity/core';
import { esc, renderStatusLine } from '../views.js';

const HELP = `<b>Lazity</b> — create once, let AI handle the rest.

<b>Post something:</b> just send me
• a text idea
• a photo or video (add a caption for extra context)

I'll write captions for each platform, then you can edit, regenerate, pick platforms, publish now or schedule.

<b>Commands</b>
/setai &lt;openai|claude&gt; &lt;apiKey&gt; [model] — bring your own AI key (required)
/ai — show your AI settings · /aimodel &lt;model&gt; · /removeai
/status — recent posts & per-platform status
/style — your writing style
/setstyle &lt;field&gt; &lt;value&gt; — e.g. <code>/setstyle tone witty and direct</code>
/addexample &lt;text&gt; — add a sample of your writing
/accounts — connected accounts
/addaccount &lt;platform&gt; &lt;accountId&gt; [provider] [name]
/cancel — cancel the current edit/schedule prompt`;

const argsOf = (ctx) => ctx.message.text.split(' ').slice(1);

export function registerCommands(bot) {
  bot.start((ctx) => ctx.replyWithHTML(HELP));
  bot.help((ctx) => ctx.replyWithHTML(HELP));

  bot.command('cancel', async (ctx) => {
    ctx.session.pending = null;
    await ctx.reply('👌 Cancelled.');
  });

  bot.command('setai', async (ctx) => {
    const [provider, apiKey, model] = argsOf(ctx);
    // Never leave a secret sitting in the chat.
    await ctx.deleteMessage().catch(() => {});
    if (!provider || !apiKey) {
      const list = aiProviders.listAiProviders().map((p) => `${p.name} (default model: ${p.defaultModel})`).join('\n• ');
      return ctx.reply(`Usage: /setai <provider> <apiKey> [model]\n\nProviders:\n• ${list}\n\n("claude" works as an alias for anthropic)`);
    }
    await ctx.sendChatAction('typing');
    const s = await ai.setAiKey(ctx.state.user.id, { provider, apiKey, model });
    await ctx.replyWithHTML(`🔐 Key verified and saved (encrypted).\n<b>${s.label}</b> · <code>${esc(s.model)}</code> · ${s.keyHint}\n\nI deleted your message so the key isn't left in the chat.`);
  });

  bot.command('ai', async (ctx) => {
    const s = await ai.getAiSettings(ctx.state.user.id);
    if (!s) return ctx.reply('No AI key set. Use /setai <openai|claude> <apiKey> [model]');
    await ctx.replyWithHTML(`🤖 <b>${s.label}</b>\nModel: <code>${esc(s.model)}</code>\nKey: ${s.keyHint}`);
  });

  bot.command('aimodel', async (ctx) => {
    const [model] = argsOf(ctx);
    if (!model) return ctx.reply('Usage: /aimodel <model-name>');
    const s = await ai.setAiModel(ctx.state.user.id, model);
    await ctx.replyWithHTML(`✅ Now using <code>${esc(s.model)}</code>.`);
  });

  bot.command('removeai', async (ctx) => {
    await ai.removeAiKey(ctx.state.user.id);
    await ctx.reply('🗑 AI key removed.');
  });

  bot.command('status', async (ctx) => {
    const items = await content.listRecentContent({ userId: ctx.state.user.id, limit: 5 });
    if (!items.length) return ctx.reply('Nothing yet. Send me an idea or a photo!');
    await ctx.replyWithHTML(items.map(renderStatusLine).join('\n\n'));
  });

  bot.command('style', async (ctx) => {
    const s = await style.getStyle(ctx.state.user.id);
    const lines = [
      `<b>tone</b>: ${esc(s.tone)}`,
      `<b>language</b>: ${esc(s.language)}`,
      `<b>emojiUsage</b>: ${esc(s.emojiUsage)}`,
      `<b>hashtagPreference</b>: ${esc(s.hashtagPreference)}`,
      `<b>captionLength</b>: ${esc(s.captionLength)}`,
      `<b>avoidWords</b>: ${esc(s.avoidWords.join(', ') || '—')}`,
      `<b>examples</b>: ${s.examples.length}`,
      `<b>platformInstructions</b>: <code>${esc(JSON.stringify(s.platformInstructions))}</code>`,
    ];
    await ctx.replyWithHTML(`🎨 <b>Your writing style</b>\n\n${lines.join('\n')}\n\nEdit with /setstyle &lt;field&gt; &lt;value&gt;\nPlatform-specific: <code>/setstyle LINKEDIN no emojis</code>`);
  });

  bot.command('setstyle', async (ctx) => {
    const [field, ...rest] = argsOf(ctx);
    const value = rest.join(' ');
    if (!field || !value) return ctx.reply('Usage: /setstyle <field> <value>');
    const userId = ctx.state.user.id;

    // "/setstyle LINKEDIN keep it short" -> platform-specific instruction
    const platform = field.toUpperCase();
    if (PLATFORM_LABELS[platform]) {
      const current = await style.getStyle(userId);
      await style.updateStyle(userId, { platformInstructions: { ...current.platformInstructions, [platform]: value } });
    } else {
      await style.updateStyle(userId, { [field]: value });
    }
    await ctx.reply(`✅ Updated ${field}.`);
  });

  bot.command('addexample', async (ctx) => {
    const text = argsOf(ctx).join(' ').trim();
    if (!text) return ctx.reply('Usage: /addexample <a post you wrote>');
    const s = await style.getStyle(ctx.state.user.id);
    await style.updateStyle(ctx.state.user.id, { examples: [...s.examples, text].slice(-10) });
    await ctx.reply(`✅ Example saved (${Math.min(s.examples.length + 1, 10)}/10).`);
  });

  bot.command('accounts', async (ctx) => {
    const list = (await accounts.listAccounts(ctx.state.user.id)).filter((a) => a.active);
    if (!list.length) {
      return ctx.replyWithHTML('No accounts connected.\n\nAdd one: <code>/addaccount instagram &lt;bufferChannelId&gt;</code>\nDefault routing: ' +
        Object.entries(DEFAULT_PROVIDER).map(([p, prov]) => `${PLATFORM_LABELS[p]}→${prov}`).join(', '));
    }
    await ctx.replyWithHTML(list.map((a) => `• <b>${PLATFORM_LABELS[a.platform]}</b> via ${a.provider} — <code>${esc(a.providerAccountId)}</code>${a.displayName ? ` (${esc(a.displayName)})` : ''}`).join('\n'));
  });

  bot.command('addaccount', async (ctx) => {
    const [platform, providerAccountId, provider, ...name] = argsOf(ctx);
    if (!platform || !providerAccountId) return ctx.reply('Usage: /addaccount <platform> <accountId> [buffer|zernio] [display name]');
    const acc = await accounts.addAccount(ctx.state.user.id, {
      platform, providerAccountId, provider: provider?.toLowerCase(), displayName: name.join(' ') || undefined,
    });
    await ctx.reply(`✅ ${PLATFORM_LABELS[acc.platform]} connected via ${acc.provider}.`);
  });
}
