import { ReviewOutputSchema, type RawFinding } from '@codementor/shared';
import { logger } from '../config.js';
import { callJson } from '../llm.js';
import type { ModuleChunk } from './modules.js';
import { REVIEW_SYSTEM, UNTRUSTED_FILE_NOTICE, wrapUntrustedFile } from './prompts.js';

const MAX_FLAWS_PER_CHUNK = 8;

function formatWithLineNumbers(content: string): string {
  const lines = content.split('\n');
  return lines
    .map((line, i) => `${String(i + 1).padStart(4, ' ')}| ${line}`)
    .join('\n');
}

export async function reviewModuleChunk(
  projectId: string,
  chunk: ModuleChunk,
  fileContents: Map<string, string>,
): Promise<RawFinding[]> {
  const fileLineMax = new Map<string, number>();
  for (const f of chunk.files) {
    fileLineMax.set(f.path, f.loc);
  }

  const fileListSummary = chunk.files
    .map((f) => `- ${f.path} (${f.loc} lines)`)
    .join('\n');

  const findingsSummary =
    chunk.existingFindings.length === 0
      ? 'None reported in these files.'
      : chunk.existingFindings
          .slice(0, 25)
          .map((f) => `- [${f.source}/${f.severity}/${f.category}] ${f.file}:${f.line} — ${f.issue}`)
          .join('\n');

  const renderedFiles = chunk.files
    .map((f) => {
      const raw = fileContents.get(f.path) ?? '';
      return wrapUntrustedFile(f.path, formatWithLineNumbers(raw));
    })
    .join('\n\n');

  const userPrompt = [
    UNTRUSTED_FILE_NOTICE,
    '',
    `Module: ${chunk.moduleName} (chunk ${chunk.chunkIndex} of ${chunk.totalChunks})`,
    `Module coupling: fan-in=${chunk.fanIn}, fan-out=${chunk.fanOut}`,
    `External dependencies: ${chunk.externalDeps.length > 0 ? chunk.externalDeps.join(', ') : 'none'}`,
    '',
    'Files in this review chunk:',
    fileListSummary,
    '',
    'Existing static analysis findings in these files:',
    findingsSummary,
    '',
    'Source files:',
    renderedFiles,
  ].join('\n');

  try {
    const output = await callJson(REVIEW_SYSTEM, userPrompt, ReviewOutputSchema, {
      maxTokens: 4000,
      temperature: 0,
    });

    const validated: RawFinding[] = [];
    for (const flaw of output.flaws) {
      const maxLine = fileLineMax.get(flaw.file);
      if (maxLine === undefined) continue;
      if (flaw.line < 1 || flaw.line > maxLine) continue;

      validated.push({
        file: flaw.file,
        line: flaw.line,
        category: flaw.category,
        severity: flaw.severity,
        issue: flaw.issue.trim(),
        why: flaw.why.trim(),
        hint: flaw.hint.trim(),
        source: 'llm',
      });

      if (validated.length >= MAX_FLAWS_PER_CHUNK) {
        break;
      }
    }

    return validated;
  } catch (err) {
    logger.warn(
      { projectId, module: chunk.moduleName, chunk: chunk.chunkIndex, err },
      'LLM review failed for module chunk; skipping chunk',
    );
    return [];
  }
}
