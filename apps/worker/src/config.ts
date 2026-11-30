import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadDotEnvIfPresent(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../../../.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split('\n')) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim().replace(/^['"]|['"]$/g, '');
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
    break;
  }
}

loadDotEnvIfPresent();

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const config = {
  anthropicApiKey: requireEnv('ANTHROPIC_API_KEY'),
  databaseUrl: requireEnv('DATABASE_URL'),
  llmModel: process.env.LLM_MODEL?.trim() || 'claude-sonnet-5-5',
  redisUrl: process.env.REDIS_URL?.trim() || 'redis://localhost:6379',
  workspacesDir: path.resolve(process.env.WORKSPACES_DIR?.trim() || '/workspaces'),
} as const;

export const logger = pino({
  name: 'codementor-worker',
  level: process.env.LOG_LEVEL || 'info',
});
