import '@lazity/config'; // ensures .env is loaded before Prisma reads DATABASE_URL
import { PrismaClient } from '@prisma/client';

// Reuse a single client across hot reloads.
const globalForPrisma = globalThis;
export const prisma = globalForPrisma.__lazityPrisma ?? new PrismaClient();
if (process.env.NODE_ENV !== 'production') globalForPrisma.__lazityPrisma = prisma;

export * from '@prisma/client';
