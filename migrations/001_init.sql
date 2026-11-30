CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type TEXT NOT NULL CHECK (source_type IN ('github','zip')),
  source_ref TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','done','failed')),
  stage TEXT NOT NULL DEFAULT 'queued',
  progress INT NOT NULL DEFAULT 0,
  error TEXT,
  workspace_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  summary TEXT NOT NULL,
  mermaid TEXT NOT NULL,
  stats JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS flaws (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  file TEXT NOT NULL,
  line INT NOT NULL DEFAULT 1,
  category TEXT NOT NULL CHECK (category IN
    ('security','performance','scalability','db_design','error_handling')),
  severity TEXT NOT NULL CHECK (severity IN ('critical','high','medium','low')),
  issue TEXT NOT NULL,
  why TEXT NOT NULL,
  hint TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('llm','eslint','semgrep','audit','graph')),
  rank INT NOT NULL,
  code_snippet TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS flaws_project_rank_idx ON flaws(project_id, rank);

CREATE TABLE IF NOT EXISTS hint_ladders (
  flaw_id UUID PRIMARY KEY REFERENCES flaws(id) ON DELETE CASCADE,
  level1_concept TEXT NOT NULL,
  level2_approach TEXT NOT NULL,
  level3_code TEXT NOT NULL,
  check_question TEXT NOT NULL,
  check_answer_key TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fix_progress (
  flaw_id UUID PRIMARY KEY REFERENCES flaws(id) ON DELETE CASCADE,
  current_level INT NOT NULL DEFAULT 1 CHECK (current_level BETWEEN 1 AND 3),
  level3_unlocked BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','attempted','fixed')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fix_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  flaw_id UUID NOT NULL REFERENCES flaws(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('code','check_answer')),
  submission TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('correct','partial','incorrect')),
  feedback TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
