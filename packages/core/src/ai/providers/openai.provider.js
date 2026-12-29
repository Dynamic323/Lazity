import OpenAI from 'openai';
import { AiProvider } from './base.ai-provider.js';

export class OpenAiProvider extends AiProvider {
  name = 'openai';
  label = 'OpenAI';
  defaultModel = 'gpt-4.1-mini';

  async verifyKey(apiKey) {
    await new OpenAI({ apiKey }).models.list();
  }

  async generateJson({ apiKey, model, system, text, imageUrls = [] }) {
    const res = await new OpenAI({ apiKey }).chat.completions.create({
      model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        {
          role: 'user',
          content: [{ type: 'text', text }, ...imageUrls.map((url) => ({ type: 'image_url', image_url: { url } }))],
        },
      ],
    });
    return res.choices[0].message.content;
  }
}
