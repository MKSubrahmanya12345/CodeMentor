import { Redis } from 'ioredis';
import type { ProjectStage, SseProjectEvent } from '@codementor/shared';
import { config, logger } from './config.js';
import { query } from './db.js';

const publisher = new Redis(config.redisUrl, {
  maxRetriesPerRequest: null,
});

async function publishEvent(projectId: string, event: SseProjectEvent): Promise<void> {
  try {
    await publisher.publish(`project:${projectId}`, JSON.stringify(event));
  } catch (err) {
    logger.warn({ err, projectId }, 'Failed to publish SSE event to Redis');
  }
}

export async function report(
  projectId: string,
  stage: ProjectStage,
  pct: number,
  message: string,
): Promise<void> {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  await query(
    `UPDATE projects
     SET status = 'running', stage = $2, progress = $3
     WHERE id = $1`,
    [projectId, stage, clamped],
  );
  await publishEvent(projectId, {
    event: 'progress',
    data: {
      stage,
      progress: clamped,
      message,
    },
  });
}

export async function markDone(projectId: string): Promise<void> {
  await query(
    `UPDATE projects
     SET status = 'done', stage = 'done', progress = 100, finished_at = now()
     WHERE id = $1`,
    [projectId],
  );
  await publishEvent(projectId, {
    event: 'done',
    data: {
      stage: 'done',
      progress: 100,
      message: 'Analysis complete',
    },
  });
}

export async function markFailed(projectId: string, rawMessage: string): Promise<void> {
  const error = rawMessage.slice(0, 500);
  await query(
    `UPDATE projects
     SET status = 'failed', error = $2, finished_at = now()
     WHERE id = $1`,
    [projectId, error],
  );
  await publishEvent(projectId, {
    event: 'failed',
    data: { error },
  });
}
