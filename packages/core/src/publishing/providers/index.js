import { BufferProvider } from './buffer.provider.js';
import { ZernioProvider } from './zernio.provider.js';

/** Provider registry. Adding a provider = write an adapter + register it here. Nothing else changes. */
const registry = new Map();

export function registerProvider(provider) {
  registry.set(provider.name, provider);
}

export function getProvider(name) {
  const provider = registry.get(name);
  if (!provider) throw new Error(`Unknown publishing provider: ${name}`);
  return provider;
}

export function listProviders() {
  return [...registry.values()].map((p) => ({ name: p.name, platforms: p.platforms }));
}

registerProvider(new BufferProvider());
registerProvider(new ZernioProvider());

export { PublishingProvider } from './base.provider.js';
