import Anthropic from '@anthropic-ai/sdk';
import type { ZodSchema } from 'zod';
import { config } from './config.js';

const MAX_CONCURRENT = 4;
const MAX_USER_CHARS = 60_000;
const BACKOFF_MS = [1000, 2000, 4000];

const client = new Anthropic({
  apiKey: config.anthropicApiKey,
});

let activeCount = 0;
const waitQueue: Array<() => void> = [];

async function acquireSemaphore(): Promise<void> {
  if (activeCount < MAX_CONCURRENT) {
    activeCount += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    waitQueue.push(() => {
      activeCount += 1;
      resolve();
    });
  });
}

function releaseSemaphore(): void {
  activeCount -= 1;
  const next = waitQueue.shift();
  if (next) next();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = Number((err as { status?: unknown }).status);
    return status === 429 || (status >= 500 && status < 600);
  }
  return false;
}

function truncatePrompt(text: string): string {
  if (text.length <= MAX_USER_CHARS) return text;
  return `${text.slice(0, MAX_USER_CHARS)}\n\n[...truncated due to length...]`;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (match) return match[1].trim();
  return trimmed;
}

export interface CallOptions {
  maxTokens?: number;
  temperature?: number;
}

async function rawComplete(
  system: string,
  user: string,
  opts?: CallOptions,
): Promise<string> {
  const truncatedUser = truncatePrompt(user);
  await acquireSemaphore();
  try {
    let lastError: unknown;
    for (let attempt = 0; attempt < BACKOFF_MS.length; attempt += 1) {
      try {
        const response = await client.messages.create({
          model: config.llmModel,
          max_tokens: opts?.maxTokens ?? 4000,
          temperature: opts?.temperature ?? 0,
          system,
          messages: [{ role: 'user', content: truncatedUser }],
        });
        const textBlocks = response.content
          .filter((block): block is Anthropic.TextBlock => block.type === 'text')
          .map((block) => block.text);
        return textBlocks.join('\n').trim();
      } catch (err) {
        lastError = err;
        if (!isRetryableError(err) || attempt === BACKOFF_MS.length - 1) {
          throw err;
        }
        await sleep(BACKOFF_MS[attempt]);
      }
    }
    throw lastError instanceof Error ? lastError : new Error('LLM request failed');
  } finally {
    releaseSemaphore();
  }
}

export async function callText(
  system: string,
  user: string,
  opts?: CallOptions,
): Promise<string> {
  return rawComplete(system, user, opts);
}

export async function callJson<T>(
  system: string,
  user: string,
  schema: ZodSchema<T>,
  opts?: CallOptions,
): Promise<T> {
  const firstRaw = await rawComplete(system, user, opts);
  try {
    const parsed = JSON.parse(stripJsonFences(firstRaw));
    return schema.parse(parsed);
  } catch (firstErr) {
    const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    const retryUser = `${truncatePrompt(user)}\n\nYour previous response failed JSON validation with error:\n${errMsg}\nReturn ONLY valid JSON matching the required schema, with no markdown fences or extra text.`;
    const secondRaw = await rawComplete(system, retryUser, opts);
    const parsed = JSON.parse(stripJsonFences(secondRaw));
    return schema.parse(parsed);
  }
}
