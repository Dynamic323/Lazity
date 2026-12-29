import { config, requireConfig } from '@lazity/config';
import { PublishingProvider } from './base.provider.js';
import { httpJson } from './http.js';
import { ProviderError } from '../../errors.js';

const CREATE_POST = /* GraphQL */ `
  mutation CreatePost($input: CreatePostInput!) {
    createPost(input: $input) {
      ... on PostActionSuccess { post { id dueAt } }
      ... on MutationError { message }
    }
  }
`;

/**
 * Buffer GraphQL API (https://api.buffer.com).
 * `account.providerAccountId` = Buffer channelId.
 * NOTE: verify the `assets` input shape against Buffer's current schema before going live.
 */
export class BufferProvider extends PublishingProvider {
  name = 'buffer';
  platforms = ['INSTAGRAM', 'FACEBOOK', 'TIKTOK'];

  async publish({ account, text, media }) {
    const input = {
      channelId: account.providerAccountId,
      text,
      schedulingType: 'automatic',
      mode: 'shareNow', // Lazity's own scheduler decides *when*; Buffer just publishes.
    };
    if (media.length) {
      input.assets = {
        images: media.filter((m) => m.type === 'IMAGE').map((m) => ({ url: m.url })),
        videos: media.filter((m) => m.type === 'VIDEO').map((m) => ({ url: m.url, thumbnailUrl: m.thumbnailUrl })),
      };
    }

    const { data } = await httpJson(this.name, config.BUFFER_API_URL, {
      headers: { Authorization: `Bearer ${requireConfig('BUFFER_API_KEY')}` },
      body: { query: CREATE_POST, variables: { input } },
    });

    if (data?.errors?.length) {
      throw new ProviderError(`buffer: ${data.errors.map((e) => e.message).join('; ')}`, { provider: this.name, response: data });
    }
    const result = data?.data?.createPost;
    if (!result?.post) {
      throw new ProviderError(`buffer: ${result?.message ?? 'unknown error'}`, { provider: this.name, response: data });
    }
    return { providerPostId: result.post.id, raw: data };
  }
}
