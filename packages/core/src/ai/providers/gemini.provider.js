import { AiProvider } from './base.ai-provider.js';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * Google Gemini (AI Studio) provider using the REST API directly (zero extra deps).
 */
export class GeminiProvider extends AiProvider {
  name = 'gemini';
  label = 'Gemini';
  defaultModel = 'gemini-3.5-flash-lite';

  async verifyKey(apiKey) {
    const res = await fetch(`${BASE_URL}/models?pageSize=1`, {
      headers: { 'x-goog-api-key': apiKey },
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const e = new Error(err?.error?.message || res.statusText);
      e.status = res.status;
      throw e;
    }
  }

  async generateJson({ apiKey, model, system, text, imageUrls = [] }) {
    const parts = [{ text }];

    for (const url of imageUrls) {
      const imgRes = await fetch(url);
      if (!imgRes.ok) continue;
      const mimeType = imgRes.headers.get('content-type')?.split(';')[0] || 'image/jpeg';
      const data = Buffer.from(await imgRes.arrayBuffer()).toString('base64');
      parts.push({ inlineData: { mimeType, data } });
    }

    const res = await fetch(`${BASE_URL}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data?.error?.message || res.statusText);
      e.status = res.status;
      throw e;
    }

    const out = data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text)
      .filter(Boolean)
      .join('');
    if (!out) throw new Error('Gemini returned an empty response');
    return out;
  }
}
