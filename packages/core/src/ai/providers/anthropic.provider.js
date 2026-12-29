import Anthropic from '@anthropic-ai/sdk';
import { AiProvider } from './base.ai-provider.js';

export class AnthropicProvider extends AiProvider {
  name = 'anthropic';
  label = 'Claude';
  defaultModel = 'claude-sonnet-4-5';

  async verifyKey(apiKey) {
    await new Anthropic({ apiKey }).models.list({ limit: 1 });
  }

  async generateJson({ apiKey, model, system, text, imageUrls = [] }) {
    const res = await new Anthropic({ apiKey }).messages.create({
      model,
      max_tokens: 4096,
      system,
      messages: [
        {
          role: 'user',
          content: [
            ...imageUrls.map((url) => ({ type: 'image', source: { type: 'url', url } })),
            { type: 'text', text },
          ],
        },
      ],
    });
    return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
}
