import { Queue } from 'bullmq';
import { QUEUE } from '@wi/shared';

export function redisConnection() {
  const url = process.env.WI_REDIS_URL;
  if (!url) return null;
  const u = new URL(url);
  return { host: u.hostname, port: Number(u.port || 6379), password: process.env.WI_REDIS_PASS || u.password || undefined, maxRetriesPerRequest: null };
}

let queue: Queue | null = null;
export function fixQueue(): Queue | null {
  const connection = redisConnection();
  if (!connection) return null;
  queue ||= new Queue(QUEUE, { connection, prefix: process.env.WI_REDIS_PREFIX || 'wi', defaultJobOptions: { removeOnComplete: 100, removeOnFail: 100, attempts: 1 } });
  return queue;
}
