import fs from 'node:fs/promises';
import path from 'node:path';
import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { AnalyzeJobData, RawFinding } from '@codementor/shared';
import { config, logger } from './config.js';
import { pool } from './db.js';
import { markDone, markFailed, report } from './progress.js';
import { cloneRepository } from './ingest/clone.js';
import { unzipSafe } from './ingest/unzip.js';
import { filterWorkspace } from './ingest/filter.js';
import { analyzeAst } from './analyze/ast.js';
import { buildDepGraph } from './analyze/depgraph.js';
import { runEslint } from './analyze/eslint.js';
import { runSemgrep } from './analyze/semgrep.js';
import { runNpmAudit } from './analyze/audit.js';
import { groupFilesIntoModuleChunks } from './review/modules.js';
import { reviewModuleChunk } from './review/reviewModule.js';
import {
  computeReportStats,
  generateExecutiveSummary,
  synthesizeAndRankFlaws,
} from './review/synthesize.js';
import { buildMermaidDiagram } from './review/mermaid.js';
import { generateTopHintLadders } from './review/ladder.js';

const JOB_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes

async function runConcurrently<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await fn(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

async function executePipeline(job: Job<AnalyzeJobData>): Promise<void> {
  const { projectId, sourceType, sourceRef, zipPath } = job.data;
  const workspaceRoot = path.join(config.workspacesDir, projectId);
  const srcDir = path.join(workspaceRoot, 'src');

  // 1. Ingest (0 - 15)
  await report(projectId, 'ingest', 2, 'Fetching project source files...');
  await fs.mkdir(srcDir, { recursive: true });

  if (sourceType === 'github') {
    await cloneRepository(sourceRef, srcDir);
  } else {
    const resolvedZip = zipPath || path.join(workspaceRoot, 'upload.zip');
    await unzipSafe(resolvedZip, srcDir);
  }

  await report(projectId, 'ingest', 10, 'Validating Node.js project and filtering source files...');
  const filtered = await filterWorkspace(srcDir);
  await report(
    projectId,
    'ingest',
    15,
    `Ingested ${filtered.codeFiles.length} source files (${filtered.totalLoc.toLocaleString()} LOC)`,
  );

  // 2. Parse: AST + Dependency Graph (15 - 30)
  await report(projectId, 'parse', 18, 'Parsing JavaScript/TypeScript AST...');
  const astResult = analyzeAst(filtered.codeFiles, filtered.fileContents);

  await report(projectId, 'parse', 25, 'Building module dependency graph and detecting cycles...');
  const depResult = buildDepGraph(astResult.files);
  await report(
    projectId,
    'parse',
    30,
    `Dependency graph built (${depResult.graph.cycles.length} cycle(s) detected)`,
  );

  // 3. Static Analysis Tools (30 - 50)
  await report(projectId, 'tools', 32, 'Running ESLint security and Node checks...');
  let eslintFindings: RawFinding[] = [];
  try {
    eslintFindings = await runEslint(projectId, srcDir);
  } catch (err) {
    logger.warn({ projectId, err }, 'ESLint wrapper threw unexpectedly');
  }

  await report(projectId, 'tools', 40, 'Running Semgrep security rulesets...');
  let semgrepFindings: RawFinding[] = [];
  try {
    semgrepFindings = await runSemgrep(projectId, srcDir);
  } catch (err) {
    logger.warn({ projectId, err }, 'Semgrep wrapper threw unexpectedly');
  }

  await report(projectId, 'tools', 46, 'Auditing npm lockfile dependencies...');
  let auditFindings: RawFinding[] = [];
  try {
    auditFindings = await runNpmAudit(projectId, srcDir, filtered.lockfilePaths);
  } catch (err) {
    logger.warn({ projectId, err }, 'npm audit wrapper threw unexpectedly');
  }

  const staticFindings: RawFinding[] = [
    ...filtered.envFindings,
    ...astResult.findings,
    ...depResult.findings,
    ...eslintFindings,
    ...semgrepFindings,
    ...auditFindings,
  ];
  await report(
    projectId,
    'tools',
    50,
    `Static analysis completed (${staticFindings.length} raw signal(s))`,
  );

  // 4. Module-by-Module LLM Review (50 - 80)
  const { moduleCount, chunks } = groupFilesIntoModuleChunks(
    filtered.codeFiles,
    filtered.contextFiles,
    filtered.fileContents,
    depResult.graph,
    staticFindings,
  );

  await report(
    projectId,
    'review',
    52,
    `Reviewing ${moduleCount} module(s) across ${chunks.length} chunk(s)...`,
  );

  let reviewedChunks = 0;
  const chunkResults = await runConcurrently(chunks, 3, async (chunk) => {
    const res = await reviewModuleChunk(projectId, chunk, filtered.fileContents);
    reviewedChunks += 1;
    const pct = 52 + Math.round((reviewedChunks / Math.max(1, chunks.length)) * 28);
    await report(
      projectId,
      'review',
      pct,
      `Reviewed module "${chunk.moduleName}" (${reviewedChunks}/${chunks.length})`,
    );
    return res;
  });

  const llmFindings = chunkResults.flat();

  // Synthesize & rank flaws before generating ladders for top 15
  const rankedFlaws = synthesizeAndRankFlaws(
    projectId,
    [...llmFindings, ...staticFindings],
    filtered.fileContents,
  );

  // 5. Hint Ladders for Top 15 Flaws (80 - 92)
  await report(
    projectId,
    'ladder',
    80,
    `Generating Socratic hint ladders for top ${Math.min(15, rankedFlaws.length)} flaw(s)...`,
  );

  const ladders = await generateTopHintLadders(projectId, rankedFlaws, async (doneCount, total) => {
    const pct = 80 + Math.round((doneCount / Math.max(1, total)) * 12);
    await report(projectId, 'ladder', pct, `Prepared hint ladder ${doneCount}/${total}`);
  });

  // 6. Report Generation & Persistence (92 - 100)
  await report(projectId, 'report', 93, 'Building architecture diagram and executive summary...');

  const mermaid = buildMermaidDiagram(depResult.graph, rankedFlaws);
  const stats = computeReportStats(
    filtered.codeFiles.length,
    filtered.totalLoc,
    moduleCount,
    depResult.graph.cycles.length,
    filtered.truncated,
    rankedFlaws,
  );
  const summary = await generateExecutiveSummary(projectId, stats, rankedFlaws);

  await report(projectId, 'report', 97, 'Saving report and flaws to database...');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO reports (project_id, summary, mermaid, stats)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (project_id) DO UPDATE
       SET summary = EXCLUDED.summary, mermaid = EXCLUDED.mermaid, stats = EXCLUDED.stats`,
      [projectId, summary, mermaid, JSON.stringify(stats)],
    );

    for (const flaw of rankedFlaws) {
      await client.query(
        `INSERT INTO flaws
          (id, project_id, file, line, category, severity, issue, why, hint, source, rank, code_snippet)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          flaw.id,
          projectId,
          flaw.file,
          flaw.line,
          flaw.category,
          flaw.severity,
          flaw.issue,
          flaw.why,
          flaw.hint,
          flaw.source,
          flaw.rank,
          flaw.codeSnippet,
        ],
      );

      await client.query(
        `INSERT INTO fix_progress (flaw_id, current_level, level3_unlocked, status)
         VALUES ($1, 1, false, 'open')
         ON CONFLICT (flaw_id) DO NOTHING`,
        [flaw.id],
      );

      const ladder = ladders.get(flaw.id);
      if (ladder) {
        await client.query(
          `INSERT INTO hint_ladders
            (flaw_id, level1_concept, level2_approach, level3_code, check_question, check_answer_key)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (flaw_id) DO NOTHING`,
          [
            flaw.id,
            ladder.level1_concept,
            ladder.level2_approach,
            ladder.level3_code,
            ladder.check_question,
            ladder.check_answer_key,
          ],
        );
      }
    }

    await client.query('COMMIT');
  } catch (dbErr) {
    await client.query('ROLLBACK');
    throw dbErr;
  } finally {
    client.release();
  }

  await markDone(projectId);
}

async function processJob(job: Job<AnalyzeJobData>): Promise<void> {
  const { projectId } = job.data;
  const workspaceRoot = path.join(config.workspacesDir, projectId);

  logger.info({ projectId, sourceType: job.data.sourceType }, 'Starting project analysis');

  let timeoutHandle: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error('Analysis timed out after 15 minutes'));
    }, JOB_TIMEOUT_MS);
  });

  try {
    await Promise.race([executePipeline(job), timeoutPromise]);
    logger.info({ projectId }, 'Completed project analysis');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected analysis failure';
    logger.error({ projectId, err: message }, 'Project analysis failed');
    await markFailed(projectId, message).catch((markErr) => {
      logger.error({ projectId, err: markErr }, 'Failed to mark project failed in DB');
    });
    throw err;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    await fs.rm(workspaceRoot, { recursive: true, force: true }).catch((rmErr) => {
      logger.warn({ projectId, err: rmErr }, 'Failed to clean up workspace directory');
    });
  }
}

const connection = new Redis(config.redisUrl, {
  maxRetriesPerRequest: null,
});

const worker = new Worker<AnalyzeJobData>('analyze', processJob, {
  connection,
  concurrency: 2,
  lockDuration: JOB_TIMEOUT_MS,
});

worker.on('error', (err) => {
  logger.error({ err }, 'BullMQ worker error');
});

logger.info('CodeMentor worker started and listening on "analyze" queue');

async function shutdown(): Promise<void> {
  logger.info('Shutting down worker...');
  await worker.close();
  await pool.end();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
