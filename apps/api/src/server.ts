import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { config } from './config.js';
import { runMigrations } from './migrate.js';
import { projectsRoutes } from './routes/projects.js';
import { reportsRoutes } from './routes/reports.js';
import { fixesRoutes } from './routes/fixes.js';

const app = Fastify({
  logger: {
    level: 'info',
    redact: ['req.headers.authorization'],
  },
});

await app.register(cors, {
  origin: true,
});

await app.register(multipart, {
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 1,
  },
});

await app.register(rateLimit, {
  global: false,
});

app.setErrorHandler((error, _req, reply) => {
  if (error instanceof ZodError) {
    const message = error.issues.map((i) => i.message).join('; ');
    reply.code(400).send({ error: message || 'Invalid request input' });
    return;
  }

  if (error.code === 'FST_REQ_FILE_TOO_LARGE') {
    reply.code(413).send({ error: 'Zip file exceeds maximum size of 25 MB' });
    return;
  }

  const statusCode =
    typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600
      ? error.statusCode
      : 500;

  if (statusCode >= 500) {
    app.log.error({ err: error }, 'Unhandled server error');
  }

  reply.code(statusCode).send({
    error: statusCode === 500 ? 'Internal server error' : error.message,
  });
});

app.get('/api/health', async () => ({ ok: true }));

await app.register(projectsRoutes);
await app.register(reportsRoutes);
await app.register(fixesRoutes);

async function start(): Promise<void> {
  await runMigrations();
  await app.listen({ port: config.port, host: '0.0.0.0' });
}

start().catch((err) => {
  app.log.fatal({ err }, 'Failed to start API server');
  process.exit(1);
});
