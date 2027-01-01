import { OpenAiProvider } from './openai.provider.js';
import { AnthropicProvider } from './anthropic.provider.js';
import { GeminiProvider } from './gemini.provider.js';
import { ValidationError } from '../../errors.js';

const registry = new Map();

export function registerAiProvider(provider) {
  registry.set(provider.name, provider);
}

/** Accepts aliases like "claude" → anthropic, "gpt" → openai, "google" → gemini. */
const ALIASES = { claude: 'anthropic', gpt: 'openai', chatgpt: 'openai', google: 'gemini' };

export function getAiProvider(name) {
  const key = ALIASES[String(name).toLowerCase()] ?? String(name).toLowerCase();
  const provider = registry.get(key);
  if (!provider) throw new ValidationError(`Unknown AI provider "${name}". Available: ${[...registry.keys()].join(', ')}`);
  return provider;
}

export function listAiProviders() {
  return [...registry.values()].map((p) => ({ name: p.name, label: p.label, defaultModel: p.defaultModel }));
}

registerAiProvider(new OpenAiProvider());
registerAiProvider(new AnthropicProvider());
registerAiProvider(new GeminiProvider());
