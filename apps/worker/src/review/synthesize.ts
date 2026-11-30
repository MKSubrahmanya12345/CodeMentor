import crypto from 'node:crypto';
import type {
  Flaw,
  FlawCategory,
  FlawSeverity,
  FlawSource,
  RawFinding,
  ReportStats,
} from '@codementor/shared';
import { logger } from '../config.js';
import { callText } from '../llm.js';
import { SUMMARY_SYSTEM, UNTRUSTED_FILE_NOTICE } from './prompts.js';

const MAX_TOTAL_FLAWS = 60;

const SEVERITY_SCORE: Record<FlawSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const CATEGORY_WEIGHT: Record<FlawCategory, number> = {
  security: 5,
  db_design: 4,
  scalability: 3,
  performance: 2,
  error_handling: 1,
};

const SOURCE_WEIGHT: Record<FlawSource, number> = {
  llm: 5,
  semgrep: 4,
  eslint: 3,
  audit: 2,
  graph: 1,
};

export function synthesizeAndRankFlaws(
  projectId: string,
  allFindings: RawFinding[],
  fileContents: Map<string, string>,
): Flaw[] {
  const deduped: RawFinding[] = [];

  for (const incoming of allFindings) {
    const matchIdx = deduped.findIndex(
      (existing) =>
        existing.file === incoming.file &&
        existing.category === incoming.category &&
        Math.abs(existing.line - incoming.line) <= 3,
    );

    if (matchIdx === -1) {
      deduped.push({ ...incoming });
      continue;
    }

    const existing = deduped[matchIdx];
    const higherSeverity =
      SEVERITY_SCORE[incoming.severity] > SEVERITY_SCORE[existing.severity]
        ? incoming.severity
        : existing.severity;

    const preferIncomingText =
      incoming.source === 'llm' ||
      (existing.source !== 'llm' &&
        SEVERITY_SCORE[incoming.severity] > SEVERITY_SCORE[existing.severity]);

    deduped[matchIdx] = {
      file: preferIncomingText ? incoming.file : existing.file,
      line: preferIncomingText ? incoming.line : existing.line,
      category: existing.category,
      severity: higherSeverity,
      issue: preferIncomingText ? incoming.issue : existing.issue,
      why: incoming.source === 'llm' ? incoming.why : existing.source === 'llm' ? existing.why : incoming.why,
      hint:
        incoming.source === 'llm'
          ? incoming.hint
          : existing.source === 'llm'
            ? existing.hint
            : incoming.hint,
      source:
        SOURCE_WEIGHT[incoming.source] > SOURCE_WEIGHT[existing.source]
          ? incoming.source
          : existing.source,
    };
  }

  deduped.sort((a, b) => {
    const sevDiff = SEVERITY_SCORE[b.severity] - SEVERITY_SCORE[a.severity];
    if (sevDiff !== 0) return sevDiff;

    const catDiff = CATEGORY_WEIGHT[b.category] - CATEGORY_WEIGHT[a.category];
    if (catDiff !== 0) return catDiff;

    const srcDiff = SOURCE_WEIGHT[b.source] - SOURCE_WEIGHT[a.source];
    if (srcDiff !== 0) return srcDiff;

    return a.file.localeCompare(b.file) || a.line - b.line;
  });

  const capped = deduped.slice(0, MAX_TOTAL_FLAWS);

  return capped.map((finding, idx) => ({
    id: crypto.randomUUID(),
    projectId,
    file: finding.file,
    line: finding.line,
    category: finding.category,
    severity: finding.severity,
    issue: finding.issue,
    why: finding.why,
    hint: finding.hint,
    source: finding.source,
    rank: idx + 1,
    codeSnippet: extractSnippet(fileContents.get(finding.file), finding.line),
  }));
}

function extractSnippet(content: string | undefined, targetLine: number): string | null {
  if (!content) return null;
  const lines = content.split('\n');
  const startIdx = Math.max(0, targetLine - 1 - 7);
  const endIdx = Math.min(lines.length, targetLine - 1 + 8);
  const slice = lines.slice(startIdx, endIdx).join('\n');
  return slice.trim().length > 0 ? slice : null;
}

export function computeReportStats(
  fileCount: number,
  totalLoc: number,
  moduleCount: number,
  cycleCount: number,
  truncated: boolean,
  flaws: Flaw[],
): ReportStats {
  const bySeverity: Record<FlawSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const byCategory: Record<FlawCategory, number> = {
    security: 0,
    performance: 0,
    scalability: 0,
    db_design: 0,
    error_handling: 0,
  };

  for (const flaw of flaws) {
    bySeverity[flaw.severity] += 1;
    byCategory[flaw.category] += 1;
  }

  return {
    files: fileCount,
    loc: totalLoc,
    modules: moduleCount,
    cycles: cycleCount,
    ...(truncated ? { truncated: true } : {}),
    bySeverity,
    byCategory,
  };
}

export async function generateExecutiveSummary(
  projectId: string,
  stats: ReportStats,
  flaws: Flaw[],
): Promise<string> {
  const topFlaws = flaws.slice(0, 10);
  if (topFlaws.length === 0) {
    return `We analyzed ${stats.files} source files (${stats.loc.toLocaleString()} lines of code) across ${stats.modules} modules and found no significant security, performance, scalability, database, or error-handling flaws. Your module boundaries look clean with ${stats.cycles} circular dependency cycles detected. Keep maintaining clear separation of concerns and input validation as your project grows.`;
  }

  const topFlawsText = topFlaws
    .map(
      (f) =>
        `#${f.rank} [${f.severity.toUpperCase()} / ${f.category}] ${f.file}:${f.line} — ${f.issue}. Consequence: ${f.why}`,
    )
    .join('\n');

  const userPrompt = [
    UNTRUSTED_FILE_NOTICE,
    '',
    `Project stats: ${JSON.stringify(stats)}`,
    '',
    'Top ranked flaws:',
    topFlawsText,
  ].join('\n');

  try {
    const text = await callText(SUMMARY_SYSTEM, userPrompt, {
      maxTokens: 1000,
      temperature: 0.2,
    });
    return text.trim();
  } catch (err) {
    logger.warn({ projectId, err }, 'Failed to generate LLM summary; using fallback summary');
    const topThree = topFlaws
      .slice(0, 3)
      .map((f) => `${f.issue} in ${f.file}`)
      .join('; ');
    return `CodeMentor analyzed ${stats.files} files (${stats.loc.toLocaleString()} LOC) across ${stats.modules} modules and identified ${flaws.length} ranked issues (${stats.bySeverity.critical} critical, ${stats.bySeverity.high} high, ${stats.bySeverity.medium} medium, ${stats.bySeverity.low} low). The architecture contains ${stats.cycles} circular dependency cycle(s). Focus first on resolving the top priorities: ${topThree}.`;
  }
}
