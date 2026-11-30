import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import {
  CreateProjectBodySchema,
  UuidParamSchema,
  type ProjectStage,
  type ProjectStatus,
} from '@codementor/shared';
import { config } from '../config.js';
import { query } from '../db.js';
import { enqueueAnalyzeJob } from '../queue.js';
import { streamProjectEvents } from '../sse.js';

export async function projectsRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/api/projects',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 hour',
        },
      },
    },
    async (req, reply) => {
      const projectId = crypto.randomUUID();
      const workspaceDir = path.join(config.workspacesDir, projectId);

      if (req.isMultipart()) {
        const part = await req.file();
        if (!part || part.fieldname !== 'file') {
          return reply.code(400).send({ error: 'Multipart upload must include a "file" field' });
        }

        const filename = path.basename(part.filename || 'upload.zip');
        if (!filename.toLowerCase().endsWith('.zip')) {
          part.file.resume();
          return reply.code(400).send({ error: 'Uploaded file must be a .zip archive' });
        }

        await fs.mkdir(workspaceDir, { recursive: true });
        const zipPath = path.join(workspaceDir, 'upload.zip');

        try {
          await pipeline(part.file, createWriteStream(zipPath));
        } catch (err) {
          await fs.rm(workspaceDir, { recursive: true, force: true }).catch(() => undefined);
          throw err;
        }

        if (part.file.truncated) {
          await fs.rm(workspaceDir, { recursive: true, force: true }).catch(() => undefined);
          return reply.code(413).send({ error: 'Zip file exceeds maximum size of 25 MB' });
        }

        await query(
          `INSERT INTO projects (id, source_type, source_ref, status, stage, progress, workspace_path)
           VALUES ($1, 'zip', $2, 'queued', 'queued', 0, $3)`,
          [projectId, filename, workspaceDir],
        );

        await enqueueAnalyzeJob({
          projectId,
          sourceType: 'zip',
          sourceRef: filename,
          zipPath,
        });

        return reply.code(201).send({ projectId });
      }

      const body = CreateProjectBodySchema.parse(req.body);
      const cleanUrl = body.githubUrl.replace(/\/+$/, '');

      await query(
        `INSERT INTO projects (id, source_type, source_ref, status, stage, progress, workspace_path)
         VALUES ($1, 'github', $2, 'queued', 'queued', 0, $3)`,
        [projectId, cleanUrl, workspaceDir],
      );

      await enqueueAnalyzeJob({
        projectId,
        sourceType: 'github',
        sourceRef: cleanUrl,
      });

      return reply.code(201).send({ projectId });
    },
  );

  app.get('/api/projects/:id', async (req, reply) => {
    const { id } = UuidParamSchema.parse(req.params);
    const res = await query<{
      id: string;
      status: ProjectStatus;
      stage: ProjectStage;
      progress: number;
      error: string | null;
    }>('SELECT id, status, stage, progress, error FROM projects WHERE id = $1', [id]);

    if (res.rowCount === 0) {
      return reply.code(404).send({ error: 'Project not found' });
    }

    return reply.send(res.rows[0]);
  });

  app.get('/api/projects/:id/events', async (req, reply) => {
    const { id } = UuidParamSchema.parse(req.params);
    await streamProjectEvents(req, reply, id);
  });
}
