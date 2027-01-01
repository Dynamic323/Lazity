import { Worker } from 'bullmq';
import { logger } from '@lazity/config';
import { publishing, queue, notifications } from '@lazity/core';
import { notifyResult } from './notifier.js';

const RECONCILE_EVERY_MS = 5 * 60_000;

const worker = new Worker(
  queue.PUBLISH_QUEUE,
  async (job) => {
    const { publishingJobId } = job.data;
    const isLastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    logger.info({ publishingJobId, attempt: job.attemptsMade + 1 }, 'publishing');

    const result = await publishing.executePublishingJob(publishingJobId, { isLastAttempt });

    // Throwing tells BullMQ to retry with exponential backoff.
    if (result.outcome === 'retry') throw new Error(result.error);
    if (result.outcome === 'published' || result.outcome === 'failed') await notifyResult(result);
    return result.outcome;
  },
  { connection: queue.createRedisConnection(), concurrency: 5 },
);

worker.on('failed', (job, err) => logger.warn({ id: job?.id, err: err.message }, 'attempt failed, will retry if attempts remain'));
worker.on('error', (err) => logger.error({ err }, 'worker error'));

// Safety net: make sure every SCHEDULED job in Postgres is actually in Redis.
await publishing.reconcileScheduledJobs().catch((err) => logger.error({ err }, 'reconcile failed'));
const reconcileTimer = setInterval(
  () => publishing.reconcileScheduledJobs().catch((err) => logger.error({ err }, 'reconcile failed')),
  RECONCILE_EVERY_MS,
);

logger.info('⚙️  Lazity worker running');

const shutdown = async (signal) => {
  logger.info(`${signal} received, draining worker`);
  clearInterval(reconcileTimer);
  await worker.close();
  await queue.closeQueue();
  await notifications.closeNotificationPublisher();
  process.exit(0);
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
