import { config, requireConfig } from '@lazity/config';
import { PublishingProvider } from './base.provider.js';
import { httpJson } from './http.js';

const PLATFORM_IDS = { LINKEDIN: 'linkedin', X: 'twitter', INSTAGRAM: 'instagram', FACEBOOK: 'facebook', TIKTOK: 'tiktok' };

/**
 * Zernio REST API — POST /v2/posts.
 * `account.providerAccountId` = Zernio social account id.
 * Uses Idempotency-Key so retries can never create a duplicate post.
 */
export class ZernioProvider extends PublishingProvider {
  name = 'zernio';
  platforms = ['LINKEDIN', 'X', 'INSTAGRAM', 'FACEBOOK', 'TIKTOK'];

  async publish({ platform, account, text, media, idempotencyKey }) {
    const body = {
      content: text,
      platforms: [{ platform: PLATFORM_IDS[platform], accountId: account.providerAccountId }],
      publishNow: true,
    };
    if (media.length) body.mediaItems = media.map((m) => ({ type: m.type.toLowerCase(), url: m.url }));

    const { data, headers } = await httpJson(this.name, `${config.ZERNIO_BASE_URL}/v2/posts`, {
      headers: {
        Authorization: `Bearer ${requireConfig('ZERNIO_API_KEY')}`,
        'Idempotency-Key': idempotencyKey,
      },
      body,
    });

    const providerPostId = data?.id ?? data?.post?.id ?? headers.get('location')?.split('/').pop();
    return { providerPostId, postUrl: data?.url ?? data?.post?.url, raw: data };
  }
}
