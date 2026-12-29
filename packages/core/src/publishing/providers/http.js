import { ProviderError, isRetryableHttpStatus } from '../../errors.js';

/** Small fetch wrapper that converts HTTP/network failures into ProviderErrors. */
export async function httpJson(provider, url, { method = 'POST', headers = {}, body, timeoutMs = 30_000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    // Network error / timeout — temporary.
    throw new ProviderError(`${provider}: network error: ${err.message}`, { provider, retryable: true });
  }

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const msg = data?.message || data?.error?.message || data?.error || res.statusText;
    throw new ProviderError(`${provider}: HTTP ${res.status} ${msg}`, {
      provider,
      status: res.status,
      retryable: isRetryableHttpStatus(res.status),
      response: data,
    });
  }
  return { data, headers: res.headers, status: res.status };
}
