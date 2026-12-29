/**
 * The contract every publishing provider implements.
 * The core engine only ever talks to this shape — never to Buffer/Zernio directly.
 *
 * @typedef {Object} PublishRequest
 * @property {string} platform        - INSTAGRAM | FACEBOOK | TIKTOK | LINKEDIN | X
 * @property {{ providerAccountId: string }} account
 * @property {string} text
 * @property {{ type: 'IMAGE'|'VIDEO', url: string, thumbnailUrl?: string }[]} media
 * @property {string} idempotencyKey  - stable per (content, platform); providers that support it must forward it
 *
 * @typedef {Object} PublishResult
 * @property {string=} providerPostId
 * @property {string=} postUrl
 * @property {any=} raw
 */
export class PublishingProvider {
  /** @type {string} */
  name = 'base';

  /** @type {string[]} */
  platforms = [];

  supports(platform) {
    return this.platforms.includes(platform);
  }

  /** @param {PublishRequest} _req @returns {Promise<PublishResult>} */
  async publish(_req) {
    throw new Error(`${this.name}.publish() not implemented`);
  }
}
