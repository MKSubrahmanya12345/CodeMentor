import type { FastifyReply, FastifyRequest } from 'fastify';
import { Redis } from 'ioredis';
import type { ProjectStage, ProjectStatus, SseProjectEvent } from '@codementor/shared';
import { config } from './config.js';
import { query } from './db.js';

const subscriber = new Redis(config.redisUrl, {
  maxRetriesPerRequest: null,
});

type Listener = (rawMessage: string) => void;
const channelListeners = new Map<string, Set<Listener>>();

subscriber.on('message', (channel: string, message: string) => {
  const listeners = channelListeners.get(channel);
  if (!listeners) return;
  for (const listener of listeners) {
    listener(message);
  }
});

async function addChannelListener(channel: string, listener: Listener): Promise<void> {
  let set = channelListeners.get(channel);
  if (!set) {
    set = new Set();
    channelListeners.set(channel, set);
    await subscriber.subscribe(channel);
  }
  set.add(listener);
}

async function removeChannelListener(channel: string, listener: Listener): Promise<void> {
  const set = channelListeners.get(channel);
  if (!set) return;
  set.delete(listener);
  if (set.size === 0) {
    channelListeners.delete(channel);
    await subscriber.unsubscribe(channel).catch(() => undefined);
  }
}

function writeSseEvent(reply: FastifyReply, event: string, data: unknown): void {
  if (reply.raw.writableEnded) return;
  reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

interface ProjectRow {
  status: ProjectStatus;
  stage: ProjectStage;
  progress: number;
  error: string | null;
}

export async function streamProjectEvents(
  req: FastifyRequest,
  reply: FastifyReply,
  projectId: string,
): Promise<void> {
  const res = await query<ProjectRow>(
    'SELECT status, stage, progress, error FROM projects WHERE id = $1',
    [projectId],
  );

  if (res.rowCount === 0) {
    reply.code(404).send({ error: 'Project not found' });
    return;
  }

  const project = res.rows[0];
  const origin = req.headers.origin || '*';

  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    'Access-Control-Allow-Origin': origin,
  });

  if (project.status === 'done') {
    writeSseEvent(reply, 'done', {
      stage: 'done',
      progress: 100,
      message: 'Analysis complete',
    });
    reply.raw.end();
    return;
  }

  if (project.status === 'failed') {
    writeSseEvent(reply, 'failed', {
      error: project.error || 'Analysis failed',
    });
    reply.raw.end();
    return;
  }

  writeSseEvent(reply, 'progress', {
    stage: project.stage,
    progress: project.progress,
    message: `Stage: ${project.stage}`,
  });

  const channel = `project:${projectId}`;
  let cleanedUp = false;

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearInterval(pingTimer);
    void removeChannelListener(channel, onMessage);
    if (!reply.raw.writableEnded) {
      reply.raw.end();
    }
  };

  const onMessage: Listener = (rawMessage: string) => {
    try {
      const parsed = JSON.parse(rawMessage) as SseProjectEvent;
      writeSseEvent(reply, parsed.event, parsed.data);
      if (parsed.event === 'done' || parsed.event === 'failed') {
        cleanup();
      }
    } catch {
      // Ignore malformed pub/sub payloads
    }
  };

  const pingTimer = setInterval(() => {
    if (!reply.raw.writableEnded) {
      reply.raw.write(': ping\n\n');
    }
  }, 15_000);

  req.raw.on('close', cleanup);
  await addChannelListener(channel, onMessage);
}
