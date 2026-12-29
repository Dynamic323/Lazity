import { PLATFORM_GUIDELINES, PLATFORM_LABELS, PLATFORM_LIMITS } from '../constants.js';
import { describeStyle } from '../style/style.service.js';
import { AppError } from '../errors.js';

function buildSystemPrompt(style, platforms) {
  return [
    'You are Lazity, a ghostwriter that writes social media captions in the user\'s own voice.',
    '',
    'STRICT RULES:',
    '- Never invent personal experiences, achievements, facts, numbers, names, places or events.',
    '- Only describe what is visible in the media or stated by the user. If unsure, stay general.',
    '- Write as the user (first person), not about the user.',
    '- Respect each platform\'s character limit.',
    '',
    'USER WRITING STYLE:',
    describeStyle(style),
    '',
    'PLATFORM GUIDELINES:',
    ...platforms.map((p) => `- ${p} (${PLATFORM_LABELS[p]}, max ${PLATFORM_LIMITS[p]} chars): ${PLATFORM_GUIDELINES[p]}`),
    '',
    `Respond ONLY with a JSON object (no markdown, no commentary) whose keys are exactly: ${platforms.join(', ')}. Each value is the caption string.`,
  ].join('\n');
}

/** Pull the first {...} block out of model output (tolerates ```json fences / chatter). */
function parseJsonObject(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('no JSON object found');
  return JSON.parse(raw.slice(start, end + 1));
}

/**
 * Generate one caption per platform using the user's own AI provider/key.
 * @param {{ ai: { provider: import('./providers/base.ai-provider.js').AiProvider, apiKey: string, model: string },
 *           idea?: string, context?: string, media: {type:string, thumbnailUrl?:string|null}[],
 *           platforms: string[], style: object, feedback?: string }} input
 * @returns {Promise<Record<string,string>>}
 */
export async function generateCaptions({ ai, idea, context, media = [], platforms, style, feedback }) {
  const text = [
    idea ? `Post idea from the user: ${idea}` : 'The user sent media without an idea. Base the caption on what you see.',
    context ? `Extra context: ${context}` : null,
    media.some((m) => m.type === 'VIDEO') ? 'The user will post a video; any attached image is a frame from it.' : null,
    feedback ? `The user asked for a regeneration with this feedback: ${feedback}` : null,
  ].filter(Boolean).join('\n');

  const imageUrls = media.map((m) => m.thumbnailUrl).filter(Boolean);

  let raw;
  try {
    raw = await ai.provider.generateJson({ apiKey: ai.apiKey, model: ai.model, system: buildSystemPrompt(style, platforms), text, imageUrls });
  } catch (cause) {
    const status = cause.status ? ` (HTTP ${cause.status})` : '';
    throw new AppError(`${ai.provider.label} request failed${status}: ${cause.message}`, { code: 'AI_REQUEST_FAILED', cause });
  }

  let json;
  try {
    json = parseJsonObject(raw);
  } catch (cause) {
    throw new AppError('AI returned invalid JSON — try regenerating.', { code: 'AI_BAD_OUTPUT', cause });
  }

  return Object.fromEntries(
    platforms.map((p) => {
      let caption = String(json[p] ?? '').trim();
      if (caption.length > PLATFORM_LIMITS[p]) caption = caption.slice(0, PLATFORM_LIMITS[p] - 1) + '…';
      return [p, caption];
    }),
  );
}
