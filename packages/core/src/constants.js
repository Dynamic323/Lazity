export const PLATFORMS = ['INSTAGRAM', 'FACEBOOK', 'TIKTOK', 'LINKEDIN', 'X'];

export const PLATFORM_LABELS = {
  INSTAGRAM: 'Instagram',
  FACEBOOK: 'Facebook',
  TIKTOK: 'TikTok',
  LINKEDIN: 'LinkedIn',
  X: 'X',
};

/** Default routing from the PRD. A SocialAccount's `provider` overrides this. */
export const DEFAULT_PROVIDER = {
  INSTAGRAM: 'buffer',
  FACEBOOK: 'buffer',
  TIKTOK: 'buffer',
  LINKEDIN: 'zernio',
  X: 'zernio',
};

export const PLATFORM_GUIDELINES = {
  LINKEDIN: 'Professional and conversational. Short paragraphs. 0-3 hashtags at the end.',
  X: 'Concise and engaging. HARD LIMIT 280 characters including hashtags.',
  INSTAGRAM: 'Engaging, visual storytelling. End with a block of relevant hashtags.',
  FACEBOOK: 'Friendly and relatable. Light on hashtags.',
  TIKTOK: 'Short and catchy hook. A few trending-style hashtags.',
};

export const PLATFORM_LIMITS = {
  X: 280,
  LINKEDIN: 3000,
  INSTAGRAM: 2200,
  FACEBOOK: 63206,
  TIKTOK: 2200,
};

export const STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  AWAITING_APPROVAL: 'AWAITING_APPROVAL',
  SCHEDULED: 'SCHEDULED',
  PROCESSING: 'PROCESSING',
  PUBLISHED: 'PUBLISHED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
});
