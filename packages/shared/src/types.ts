export type SourceType = 'github' | 'zip';

export type ProjectStatus = 'queued' | 'running' | 'done' | 'failed';

export type ProjectStage =
  | 'queued'
  | 'ingest'
  | 'parse'
  | 'tools'
  | 'review'
  | 'ladder'
  | 'report'
  | 'done';

export type FlawCategory =
  | 'security'
  | 'performance'
  | 'scalability'
  | 'db_design'
  | 'error_handling';

export type FlawSeverity = 'critical' | 'high' | 'medium' | 'low';

export type FlawSource = 'llm' | 'eslint' | 'semgrep' | 'audit' | 'graph';

export type FixStatus = 'open' | 'attempted' | 'fixed';

export type AttemptKind = 'code' | 'check_answer';

export type Verdict = 'correct' | 'partial' | 'incorrect';

export interface AnalyzeJobData {
  projectId: string;
  sourceType: SourceType;
  sourceRef: string;
  zipPath?: string;
}

export interface ProjectStatusResponse {
  id: string;
  status: ProjectStatus;
  stage: ProjectStage;
  progress: number;
  error: string | null;
}

export type SseProjectEvent =
  | {
      event: 'progress';
      data: {
        stage: ProjectStage;
        progress: number;
        message: string;
      };
    }
  | {
      event: 'done';
      data: {
        stage: 'done';
        progress: 100;
        message: string;
      };
    }
  | {
      event: 'failed';
      data: {
        error: string;
      };
    };

export interface ReportStats {
  files: number;
  loc: number;
  modules: number;
  cycles: number;
  truncated?: boolean;
  bySeverity: Record<FlawSeverity, number>;
  byCategory: Record<FlawCategory, number>;
}

export interface Flaw {
  id: string;
  projectId: string;
  file: string;
  line: number;
  category: FlawCategory;
  severity: FlawSeverity;
  issue: string;
  why: string;
  hint: string;
  source: FlawSource;
  rank: number;
  codeSnippet: string | null;
}

export interface RawFinding {
  file: string;
  line: number;
  category: FlawCategory;
  severity: FlawSeverity;
  issue: string;
  why: string;
  hint: string;
  source: FlawSource;
  snippet?: string;
}

export interface ReportResponse {
  summary: string;
  mermaid: string;
  stats: ReportStats;
  flaws: Flaw[];
}

export interface VisibleLadder {
  level1_concept: string;
  check_question: string;
  level2_approach?: string;
  level3_code?: string;
}

export interface FixProgress {
  flawId: string;
  currentLevel: 1 | 2 | 3;
  level3Unlocked: boolean;
  status: FixStatus;
  updatedAt: string;
}

export interface FixAttempt {
  id: string;
  flawId: string;
  kind: AttemptKind;
  submission: string;
  verdict: Verdict;
  feedback: string;
  createdAt: string;
}

export interface FlawDetailResponse {
  flaw: Flaw;
  progress: FixProgress;
  ladder: VisibleLadder;
}

export interface FunctionInfo {
  name: string;
  startLine: number;
  endLine: number;
  params: number;
  complexity: number;
}

export interface FileInfo {
  path: string;
  loc: number;
  unparsed?: boolean;
  imports: string[];
  exports: string[];
  functions: FunctionInfo[];
  framework: 'express' | 'fastify' | 'koa' | null;
  hasUnhandledRejectionHandler: boolean;
}

export interface DepNode {
  file: string;
  loc: number;
  imports: string[];
  externalDeps: string[];
  fanIn: number;
  fanOut: number;
}

export interface DepGraph {
  nodes: Record<string, DepNode>;
  cycles: string[][];
  godModules: string[];
}
