import { prisma } from '@lazity/db';
import { PLATFORMS, DEFAULT_PROVIDER } from '../constants.js';
import { ValidationError } from '../errors.js';
import { getProvider } from '../publishing/providers/index.js';

export async function listAccounts(userId) {
  return prisma.socialAccount.findMany({ where: { userId }, orderBy: { platform: 'asc' } });
}

export async function findAccount(userId, platform, provider) {
  return prisma.socialAccount.findFirst({
    where: { userId, platform, active: true, ...(provider ? { provider } : {}) },
    orderBy: { createdAt: 'desc' },
  });
}

/** Register a social account that already exists in Buffer/Zernio. */
export async function addAccount(userId, { platform, providerAccountId, provider, displayName }) {
  platform = String(platform).toUpperCase();
  if (!PLATFORMS.includes(platform)) throw new ValidationError(`Platform must be one of: ${PLATFORMS.join(', ')}`);
  if (!providerAccountId) throw new ValidationError('providerAccountId is required');
  provider ??= DEFAULT_PROVIDER[platform];
  if (!getProvider(provider).supports(platform)) throw new ValidationError(`${provider} does not support ${platform}`);

  return prisma.socialAccount.upsert({
    where: { userId_platform_providerAccountId: { userId, platform, providerAccountId } },
    update: { provider, displayName, active: true },
    create: { userId, platform, provider, providerAccountId, displayName },
  });
}

export async function removeAccount(userId, accountId) {
  return prisma.socialAccount.updateMany({ where: { id: accountId, userId }, data: { active: false } });
}
