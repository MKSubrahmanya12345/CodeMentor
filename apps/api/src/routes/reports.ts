import type { FastifyInstance } from 'fastify';
import {
  UuidParamSchema,
  type Flaw,
  type FlawCategory,
  type FlawSeverity,
  type FlawSource,
  type ProjectStatus,
  type ReportResponse,
  type ReportStats,
} from '@codementor/shared';
import { query } from '../db.js';

interface FlawRow {
  id: string;
  project_id: string;
  file: string;
  line: number;
  category: FlawCategory;
  severity: FlawSeverity;
  issue: string;
  why: string;
  hint: string;
  source: FlawSource;
  rank: number;
  code_snippet: string | null;
}

export async function reportsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/projects/:id/report', async (req, reply) => {
    const { id } = UuidParamSchema.parse(req.params);

    const projRes = await query<{ status: ProjectStatus }>(
      'SELECT status FROM projects WHERE id = $1',
      [id],
    );

    if (projRes.rowCount === 0 || projRes.rows[0].status !== 'done') {
      return reply.code(404).send({ error: 'Report not available' });
    }

    const reportRes = await query<{
      summary: string;
      mermaid: string;
      stats: ReportStats;
    }>('SELECT summary, mermaid, stats FROM reports WHERE project_id = $1', [id]);

    if (reportRes.rowCount === 0) {
      return reply.code(404).send({ error: 'Report not found' });
    }

    const flawsRes = await query<FlawRow>(
      `SELECT id, project_id, file, line, category, severity, issue, why, hint, source, rank, code_snippet
       FROM flaws
       WHERE project_id = $1
       ORDER BY rank ASC`,
      [id],
    );

    const flaws: Flaw[] = flawsRes.rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      file: r.file,
      line: r.line,
      category: r.category,
      severity: r.severity,
      issue: r.issue,
      why: r.why,
      hint: r.hint,
      source: r.source,
      rank: r.rank,
      codeSnippet: r.code_snippet,
    }));

    const payload: ReportResponse = {
      summary: reportRes.rows[0].summary,
      mermaid: reportRes.rows[0].mermaid,
      stats: reportRes.rows[0].stats,
      flaws,
    };

    return reply.send(payload);
  });
}
