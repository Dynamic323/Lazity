/**
 * Contract for AI model providers (BYOK — the user's key is passed in on every call).
 */
export class AiProvider {
  /** @type {string} */ name = 'base';
  /** @type {string} */ label = 'Base';
  /** @type {string} */ defaultModel = '';

  /** Throw if the key is invalid. Should be a cheap call. */
  async verifyKey(_apiKey) {
    throw new Error(`${this.name}.verifyKey() not implemented`);
  }

  /**
   * @param {{ apiKey: string, model: string, system: string, text: string, imageUrls?: string[] }} _req
   * @returns {Promise<string>} raw text that should contain a JSON object
   */
  async generateJson(_req) {
    throw new Error(`${this.name}.generateJson() not implemented`);
  }
}
