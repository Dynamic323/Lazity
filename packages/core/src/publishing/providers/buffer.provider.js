import { config, requireConfig } from '@lazity/config';
import { PublishingProvider } from './base.provider.js';
import { httpJson } from './http.js';
import { ProviderError } from '../../errors.js';

const BUFFER_UPLOAD_URL = 'https://uploads.buffer.com/uploads/url';

const CREATE_POST = /* GraphQL */ `
  mutation CreatePost($input: CreatePostInput!) {
    createPost(input: $input) {
      ... on PostActionSuccess { post { id dueAt } }
      ... on MutationError { message }
    }
  }
`;

const GET_ORGS = /* GraphQL */ `
  query { account { organizations { id name } } }
`;

const GET_CHANNELS = /* GraphQL */ `
  query($orgId: OrganizationId!) {
    channels(input: { organizationId: $orgId }) { id name service }
  }
`;

const GET_ASSETS = /* GraphQL */ `
  query($orgId: OrganizationId!, $ids: [AssetId!]!) {
    assets(input: { organizationId: $orgId, ids: $ids }) {
      edges { node { id status } }
    }
  }
`;

const SERVICE_TO_PLATFORM = {
  instagram: 'INSTAGRAM',
  facebook: 'FACEBOOK',
  tiktok: 'TIKTOK',
  linkedin: 'LINKEDIN',
  twitter: 'X',
  x: 'X',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Buffer GraphQL API (https://api.buffer.com) + Media Upload Service (https://uploads.buffer.com).
 * `account.providerAccountId` = Buffer channelId.
 */
export class BufferProvider extends PublishingProvider {
  name = 'buffer';
  platforms = ['INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'LINKEDIN', 'X'];

  _channelOrgMap = new Map();
  _defaultOrgId = null;

  async _graphql(query, variables) {
    const { data } = await httpJson(this.name, config.BUFFER_API_URL, {
      headers: { Authorization: `Bearer ${requireConfig('BUFFER_API_KEY')}` },
      body: variables ? { query, variables } : { query },
    });
    if (data?.errors?.length) {
      throw new ProviderError(`buffer: ${data.errors.map((e) => e.message).join('; ')}`, { provider: this.name, response: data });
    }
    return data?.data;
  }

  /** Fetch all connected Buffer channels across the user's organizations. */
  async listChannels() {
    const orgData = await this._graphql(GET_ORGS);
    const orgs = orgData?.account?.organizations ?? [];
    if (orgs[0]?.id) this._defaultOrgId = orgs[0].id;

    const found = [];
    for (const org of orgs) {
      const chData = await this._graphql(GET_CHANNELS, { orgId: org.id });
      for (const ch of chData?.channels ?? []) {
        this._channelOrgMap.set(ch.id, org.id);
        const platform = SERVICE_TO_PLATFORM[String(ch.service || '').toLowerCase()];
        if (!platform) continue;
        found.push({
          provider: this.name,
          platform,
          providerAccountId: ch.id,
          displayName: ch.name || org.name || platform,
        });
      }
    }
    return found;
  }

  async _resolveOrgId(channelId) {
    if (this._channelOrgMap.has(channelId)) return this._channelOrgMap.get(channelId);
    await this.listChannels();
    const orgId = this._channelOrgMap.get(channelId) ?? this._defaultOrgId;
    if (!orgId) throw new ProviderError('buffer: could not find organizationId for channel', { provider: this.name });
    return orgId;
  }

  /** Upload a media URL to Buffer's upload service and wait until the AssetId is ready. */
  async _uploadAsset(mediaItem, organizationId) {
    const fileName = mediaItem.storageKey?.split('/').pop() || `lazity.${mediaItem.type === 'VIDEO' ? 'mp4' : 'jpg'}`;
    const { data } = await httpJson(this.name, BUFFER_UPLOAD_URL, {
      headers: {
        Authorization: `Bearer ${requireConfig('BUFFER_API_KEY')}`,
        Prefer: 'wait=30',
      },
      timeoutMs: 45_000,
      body: {
        url: mediaItem.url,
        metadata: { name: fileName, organizationId },
      },
    });

    const assetId = data?.id;
    if (!assetId) {
      throw new ProviderError('buffer: upload did not return an asset id', { provider: this.name, response: data });
    }
    if (data.status === 'ready') return assetId;
    if (data.status === 'failed') {
      throw new ProviderError('buffer: media upload failed on Buffer side', { provider: this.name, response: data });
    }

    // Poll until Buffer finishes downloading/processing (up to ~60s for videos)
    for (let i = 0; i < 20; i++) {
      await sleep(3_000);
      const res = await this._graphql(GET_ASSETS, { orgId: organizationId, ids: [assetId] });
      const status = res?.assets?.edges?.[0]?.node?.status;
      if (status === 'ready') return assetId;
      if (status === 'failed') {
        throw new ProviderError('buffer: asset processing failed', { provider: this.name, response: res });
      }
    }
    throw new ProviderError('buffer: timed out waiting for media asset to be ready', { provider: this.name, retryable: true });
  }

  _buildMetadata(platform, media) {
    const hasVideo = media.some((m) => m.type === 'VIDEO');
    if (platform === 'INSTAGRAM') {
      return { instagram: { type: hasVideo ? 'reel' : 'post', shouldShareToFeed: true } };
    }
    if (platform === 'FACEBOOK') {
      return { facebook: { type: 'post' } };
    }
    return undefined;
  }

  async publish({ platform, account, text, media }) {
    const assets = [];
    if (media.length) {
      const orgId = await this._resolveOrgId(account.providerAccountId);
      for (const m of media) {
        const id = await this._uploadAsset(m, orgId);
        assets.push(m.type === 'VIDEO' ? { video: { id } } : { image: { id } });
      }
    }

    const input = {
      channelId: account.providerAccountId,
      text,
      schedulingType: 'automatic',
      mode: 'shareNow', // Lazity's own scheduler decides *when*; Buffer just publishes.
      needsApproval: false,
      assets,
    };

    const metadata = this._buildMetadata(platform, media);
    if (metadata) input.metadata = metadata;

    const data = await this._graphql(CREATE_POST, { input });
    const result = data?.createPost;
    if (!result?.post) {
      throw new ProviderError(`buffer: ${result?.message ?? 'unknown error'}`, { provider: this.name, response: data });
    }
    return { providerPostId: result.post.id, raw: data };
  }
}
