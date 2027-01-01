import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { config } from '@lazity/config';

export const PUBLISH_QUEUE = 'lazity-publish';

export function createRedisConnection() {
  // family: 0 enables dual-stack IPv4+IPv6 (required for Railway's *.railway.internal Redis)
  return new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null, family: 0 });
}

let queue;
export function getPublishQueue() {
  queue ??= new Queue(PUBLISH_QUEUE, {
    connection: createRedisConnection(),
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      // The DB is the source of truth for history; Redis only holds pending work.
      removeOnComplete: true,
      removeOnFail: true,
    },
  });
  return queue;
}

/** Queue a publishing job. BullMQ jobId = DB job id, so the same job can't be queued twice. */
export async function enqueuePublishJob(publishingJobId, runAt) {
  const q = getPublishQueue();
  const delay = runAt ? Math.max(0, new Date(runAt).getTime() - Date.now()) : 0;
  const existing = await q.getJob(publishingJobId);
  if (existing) await existing.remove().catch(() => {});
  await q.add('publish', { publishingJobId }, { jobId: publishingJobId, delay });
}

export async function dequeuePublishJob(publishingJobId) {
  const job = await getPublishQueue().getJob(publishingJobId);
  if (job) await job.remove().catch(() => {});
}

export async function isQueued(publishingJobId) {
  return Boolean(await getPublishQueue().getJob(publishingJobId));
}

export async function closeQueue() {
  if (queue) await queue.close();
  queue = undefined;
}
