import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { AnalyzeJobData } from '@codementor/shared';
import { config } from './config.js';

export const redisConnection = new Redis(config.redisUrl, {
  maxRetriesPerRequest: null,
});

export const analyzeQueue = new Queue<AnalyzeJobData>('analyze', {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: 100,
    removeOnFail: 100,
  },
});

export async function enqueueAnalyzeJob(data: AnalyzeJobData): Promise<void> {
  await analyzeQueue.add('analyze-project', data, {
    jobId: data.projectId,
  });
}
