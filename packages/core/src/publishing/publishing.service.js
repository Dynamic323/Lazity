import { prisma } from '@lazity/db';
import { logger } from '@lazity/config';
import { STATUS } from '../constants.js';
import { ValidationError, NotFoundError } from '../errors.js';
import { getProvider } from './providers/index.js';
import { enqueuePublishJob, dequeuePublishJob, isQueued } from '../queue/index.js';
import { findAccount } from '../accounts/accounts.service.js';
import { withUrls } from '../media/media.service.js';

const LOCKED = [STATUS.PUBLISHED, STATUS.PROCESSING, STATUS.SCHEDULED];

/**
 * Approve content for the chosen platforms and queue it (now or at `scheduledAt`).
 * Each platform is handled independently: one bad platform never blocks the others.
 * @returns {Promise<{ queued: {platform:string, jobId:string}[], skipped: {platform:string, reason:string}[] }>}
 */
export async function schedulePublishing({ userId, contentId, platforms, scheduledAt = null }) {
  if (!platforms?.length) throw new ValidationError('Pick at least one platform.');
  if (scheduledAt && new Date(scheduledAt).getTime() < Date.now() - 60_000) {
    throw new ValidationError('That time is in the past.');
  }

  const content = await prisma.content.findFirst({ where: { id: contentId, userId }, include: { captions: true, jobs: true } });
  if (!content) throw new NotFoundError('Content');

  const queued = [];
  const skipped = [];

  for (const platform of platforms) {
    const caption = content.captions.find((c) => c.platform === platform);
    if (!caption?.text) { skipped.push({ platform, reason: 'no caption' }); continue; }

    const existing = content.jobs.find((j) => j.platform === platform);
    if (existing && LOCKED.includes(existing.status)) {
      skipped.push({ platform, reason: `already ${existing.status.toLowerCase()}` });
      continue;
    }

    const account = await findAccount(userId, platform);
    if (!account) { skipped.push({ platform, reason: 'no connected account (use /addaccount)' }); continue; }

    const job = await prisma.publishingJob.upsert({
      where: { contentId_platform: { contentId, platform } },
      create: { contentId, platform, provider: account.provider, status: STATUS.SCHEDULED, scheduledAt },
      update: { provider: account.provider, status: STATUS.SCHEDULED, scheduledAt, attempts: 0, lastError: null },
    });
    await enqueuePublishJob(job.id, scheduledAt);
    queued.push({ platform, jobId: job.id });
  }

  await refreshContentStatus(contentId);
  return { queued, skipped };
}

/**
 * Execute one publishing job. Called by the worker — no queue/bot knowledge in here.
 * @returns {Promise<{ outcome: 'published'|'failed'|'retry'|'skipped', job?: any, error?: string, postUrl?: string }>}
 */
export async function executePublishingJob(publishingJobId, { isLastAttempt = true } = {}) {
  // Atomic claim: only one worker can move SCHEDULED -> PROCESSING. This is the duplicate-post guard.
  const claim = await prisma.publishingJob.updateMany({
    where: { id: publishingJobId, status: STATUS.SCHEDULED },
    data: { status: STATUS.PROCESSING, attempts: { increment: 1 } },
  });
  if (claim.count === 0) {
    logger.info({ publishingJobId }, 'job not claimable (already handled or cancelled) — skipping');
    return { outcome: 'skipped' };
  }

  const job = await prisma.publishingJob.findUnique({
    where: { id: publishingJobId },
    include: { content: { include: { captions: true, media: true, user: true } } },
  });
  const { content } = job;

  try {
    const caption = content.captions.find((c) => c.platform === job.platform);
    const account = await findAccount(content.userId, job.platform, job.provider);
    if (!caption?.text) throw new ValidationError('Caption missing');
    if (!account) throw new ValidationError('Social account disconnected');

    const result = await getProvider(job.provider).publish({
      platform: job.platform,
      account,
      text: caption.text,
      media: await withUrls(content.media), // fresh URLs at publish time (works with private buckets)
      idempotencyKey: job.id,
    });

    await prisma.$transaction([
      prisma.publishingResult.create({
        data: { jobId: job.id, success: true, providerPostId: result.providerPostId, postUrl: result.postUrl, response: result.raw ?? undefined },
      }),
      prisma.publishingJob.update({ where: { id: job.id }, data: { status: STATUS.PUBLISHED, lastError: null } }),
    ]);
    await refreshContentStatus(content.id);
    return { outcome: 'published', job, postUrl: result.postUrl };
  } catch (err) {
    const retry = err.retryable === true && !isLastAttempt;
    await prisma.$transaction([
      prisma.publishingResult.create({
        data: { jobId: job.id, success: false, error: err.message, response: err.response ?? undefined },
      }),
      prisma.publishingJob.update({
        where: { id: job.id },
        data: { status: retry ? STATUS.SCHEDULED : STATUS.FAILED, lastError: err.message },
      }),
    ]);
    await refreshContentStatus(content.id);
    logger.warn({ publishingJobId, err: err.message, retry }, 'publish attempt failed');
    return { outcome: retry ? 'retry' : 'failed', job, error: err.message };
  }
}

export async function cancelContent({ userId, contentId }) {
  const content = await prisma.content.findFirst({ where: { id: contentId, userId }, include: { jobs: true } });
  if (!content) throw new NotFoundError('Content');
  for (const job of content.jobs) {
    if (job.status === STATUS.SCHEDULED || job.status === STATUS.AWAITING_APPROVAL) {
      await prisma.publishingJob.updateMany({ where: { id: job.id, status: job.status }, data: { status: STATUS.CANCELLED } });
      await dequeuePublishJob(job.id);
    }
  }
  await prisma.content.update({ where: { id: contentId }, data: { status: STATUS.CANCELLED } });
}

/** Self-healing: re-queue SCHEDULED jobs missing from Redis (e.g. after a Redis wipe). */
export async function reconcileScheduledJobs() {
  const jobs = await prisma.publishingJob.findMany({ where: { status: STATUS.SCHEDULED } });
  let requeued = 0;
  for (const job of jobs) {
    if (!(await isQueued(job.id))) {
      await enqueuePublishJob(job.id, job.scheduledAt);
      requeued++;
    }
  }
  if (requeued) logger.info({ requeued }, 'reconciled scheduled jobs');
  return requeued;
}

/** Roll per-platform job statuses up into one content status. */
export async function refreshContentStatus(contentId) {
  const jobs = await prisma.publishingJob.findMany({ where: { contentId }, select: { status: true } });
  if (!jobs.length) return;
  const has = (s) => jobs.some((j) => j.status === s);
  const all = (s) => jobs.every((j) => j.status === s);

  let status = STATUS.PUBLISHED;
  if (all(STATUS.CANCELLED)) status = STATUS.CANCELLED;
  else if (has(STATUS.PROCESSING)) status = STATUS.PROCESSING;
  else if (has(STATUS.SCHEDULED)) status = STATUS.SCHEDULED;
  else if (has(STATUS.FAILED)) status = STATUS.FAILED;

  await prisma.content.update({ where: { id: contentId }, data: { status } });
}
