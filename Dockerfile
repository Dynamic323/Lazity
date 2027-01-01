# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base

# System dependencies:
# - ffmpeg: extracts video frames for AI captioning
# - openssl & ca-certificates: required by Prisma engines and TLS requests
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy workspace manifests first for Docker layer caching
COPY package.json package-lock.json ./
COPY packages/config/package.json packages/config/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/core/package.json packages/core/package.json
COPY apps/bot/package.json apps/bot/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/whatsapp/package.json apps/whatsapp/package.json

# Install all workspace dependencies reproducibly
RUN npm ci --no-audit --no-fund

# Copy Prisma schema & generate Prisma Client inside the image
COPY packages/db/prisma packages/db/prisma
RUN npx prisma generate --schema=packages/db/prisma/schema.prisma

# Copy application source
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts

ENV NODE_ENV=production
ENV FFMPEG_PATH=ffmpeg

# Run as non-root user
RUN chown -R node:node /app
USER node

EXPOSE 3000

CMD ["node", "scripts/start.js"]
