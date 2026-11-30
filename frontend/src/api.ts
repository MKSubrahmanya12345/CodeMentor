export type Severity = 'critical' | 'high' | 'medium' | 'low';

export type Category =
  | 'security'
  | 'performance'
  | 'scalability'
  | 'db_design'
  | 'error_handling'
  | 'architecture'
  | 'maintainability';

export type Verdict = 'correct' | 'partial' | 'incorrect';

export interface ProjectInfo {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  stage: string;
  progress: number;
  error: string | null;
  repo_name: string;
  repo_url?: string;
}

export interface ActivityEvent {
  id?: number;
  ts?: string;
  type:
    | 'stage'
    | 'agent_start'
    | 'agent_end'
    | 'tool_call'
    | 'tool_result'
    | 'finding'
    | 'done'
    | 'failed';
  agent: string;
  message: string;
  stage?: string;
  progress?: number;
  error?: string;
}

export interface RepoMapData {
  project_id: string;
  languages: Record<string, { files: number; loc: number }>;
  primary_language: string;
  files: number;
  loc: number;
  manifests: Record<string, Array<{ name: string; version: string; file: string }>>;
  entrypoints: string[];
  frameworks: string[];
  summary: string;
}

export interface Finding {
  id: string;
  project_id: string;
  agent: string;
  file: string;
  line: number;
  category: Category;
  severity: Severity;
  issue: string;
  why: string;
  hint: string;
  evidence: string;
  snippet: string | null;
  rank: number;
}

export interface ReportStats {
  files: number;
  loc: number;
  modules?: number;
  cycles?: number;
  truncated?: boolean;
  languages?: Record<string, { files: number; loc: number }>;
  bySeverity: Record<Severity, number>;
  byCategory: Record<string, number>;
}

export interface ReportPayload {
  repo_name: string;
  repo_url: string;
  summary: string;
  mermaid: string;
  stats: ReportStats;
  repo_map: RepoMapData | null;
  findings: Finding[];
}

export interface VisibleLadder {
  l1_concept: string;
  check_question: string;
  l2_approach?: string;
  l3_code?: string;
}

export interface FixProgress {
  finding_id: string;
  current_level: number;
  l3_unlocked: boolean;
  status: 'open' | 'attempted' | 'fixed';
}

export interface AttemptItem {
  id: string;
  finding_id: string;
  kind: 'code' | 'check_answer';
  submission: string;
  verdict: Verdict;
  feedback: string;
  created_at: string;
}

export interface FindingDetailPayload {
  finding: Finding;
  progress: FixProgress;
  ladder: VisibleLadder;
}

export const REPO_URL_PATTERN = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._~/-]+?(\.git)?\/?$/;

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  return body;
}

export async function createProject(repoUrl: string): Promise<{ projectId: string }> {
  return apiFetch<{ projectId: string }>('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repoUrl }),
  });
}

export async function getProject(projectId: string): Promise<ProjectInfo> {
  return apiFetch<ProjectInfo>(`/api/projects/${projectId}`);
}

export async function getProjectReport(projectId: string): Promise<ReportPayload> {
  return apiFetch<ReportPayload>(`/api/projects/${projectId}/report`);
}

export async function getFindingDetail(findingId: string): Promise<FindingDetailPayload> {
  return apiFetch<FindingDetailPayload>(`/api/findings/${findingId}`);
}

export async function advanceFindingLevel(
  findingId: string,
): Promise<{ progress: FixProgress; ladder: VisibleLadder }> {
  return apiFetch<{ progress: FixProgress; ladder: VisibleLadder }>(
    `/api/findings/${findingId}/advance`,
    { method: 'POST' },
  );
}

export async function submitCheckAnswer(
  findingId: string,
  answer: string,
): Promise<{ attempt: AttemptItem; progress: FixProgress; ladder: VisibleLadder }> {
  return apiFetch<{ attempt: AttemptItem; progress: FixProgress; ladder: VisibleLadder }>(
    `/api/findings/${findingId}/check-answer`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer }),
    },
  );
}

export async function submitCodeAttempt(
  findingId: string,
  code: string,
): Promise<{ attempt: AttemptItem; progress: FixProgress; ladder: VisibleLadder }> {
  return apiFetch<{ attempt: AttemptItem; progress: FixProgress; ladder: VisibleLadder }>(
    `/api/findings/${findingId}/attempt`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    },
  );
}

export async function getFindingAttempts(findingId: string): Promise<AttemptItem[]> {
  return apiFetch<AttemptItem[]>(`/api/findings/${findingId}/attempts`);
}

export function mapFileToMonacoLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  const base = lower.split('/').pop() || lower;
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile';
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.')) : '';
  switch (ext) {
    case '.ts':
    case '.tsx':
      return 'typescript';
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.py':
      return 'python';
    case '.go':
      return 'go';
    case '.rs':
      return 'rust';
    case '.java':
      return 'java';
    case '.kt':
    case '.kts':
      return 'kotlin';
    case '.rb':
      return 'ruby';
    case '.php':
      return 'php';
    case '.cs':
      return 'csharp';
    case '.c':
    case '.h':
      return 'c';
    case '.cpp':
    case '.cc':
    case '.hpp':
      return 'cpp';
    case '.swift':
      return 'swift';
    case '.sql':
    case '.prisma':
      return 'sql';
    case '.sh':
    case '.bash':
      return 'shell';
    case '.yml':
    case '.yaml':
      return 'yaml';
    case '.json':
      return 'json';
    case '.md':
      return 'markdown';
    default:
      return 'plaintext';
  }
}
