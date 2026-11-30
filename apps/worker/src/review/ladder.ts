import { HintLadderOutputSchema, type Flaw, type HintLadderOutput } from '@codementor/shared';
import { logger } from '../config.js';
import { callJson } from '../llm.js';
import { LADDER_SYSTEM, UNTRUSTED_FILE_NOTICE, wrapUntrustedFile } from './prompts.js';

export const TOP_LADDER_COUNT = 15;

export async function generateHintLadderForFlaw(flaw: Flaw): Promise<HintLadderOutput> {
  const snippetSection = flaw.codeSnippet
    ? wrapUntrustedFile(flaw.file, flaw.codeSnippet)
    : wrapUntrustedFile(flaw.file, '// No code snippet available');

  const userPrompt = [
    UNTRUSTED_FILE_NOTICE,
    '',
    `File: ${flaw.file} (line ${flaw.line})`,
    `Category: ${flaw.category}`,
    `Severity: ${flaw.severity}`,
    `Issue: ${flaw.issue}`,
    `Why it matters: ${flaw.why}`,
    `Initial hint: ${flaw.hint}`,
    '',
    'Code snippet around the flaw:',
    snippetSection,
  ].join('\n');

  return callJson(LADDER_SYSTEM, userPrompt, HintLadderOutputSchema, {
    maxTokens: 2500,
    temperature: 0.1,
  });
}

export async function generateTopHintLadders(
  projectId: string,
  flaws: Flaw[],
  onStep?: (completed: number, total: number) => Promise<void>,
): Promise<Map<string, HintLadderOutput>> {
  const targets = flaws.slice(0, TOP_LADDER_COUNT);
  const results = new Map<string, HintLadderOutput>();
  if (targets.length === 0) return results;

  const concurrency = 3;
  let nextIdx = 0;
  let completed = 0;

  async function workerLoop(): Promise<void> {
    while (nextIdx < targets.length) {
      const idx = nextIdx;
      nextIdx += 1;
      const flaw = targets[idx];
      try {
        const ladder = await generateHintLadderForFlaw(flaw);
        results.set(flaw.id, ladder);
      } catch (err) {
        logger.warn(
          { projectId, flawId: flaw.id, rank: flaw.rank, err },
          'Failed to pre-generate hint ladder; will lazily generate on demand',
        );
      }
      completed += 1;
      if (onStep) {
        await onStep(completed, targets.length);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, targets.length) }, () => workerLoop()),
  );

  return results;
}
