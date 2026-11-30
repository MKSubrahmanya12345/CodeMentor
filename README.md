# RepoMind

RepoMind is a language-agnostic, multi-agent codebase analyzer and Socratic programming tutor. Paste **any public Git repository URL** (Python, TypeScript/JS, Go, Java/Kotlin, Rust, Ruby, PHP, C#, C/C++, Swift, SQL, Docker) and a coordinated team of AI agents explores the repository via read-only static tools, streams live agent/tool activity over SSE, builds a Mermaid module architecture diagram, ranks real engineering & security flaws, and coaches learners through fixing each flaw via a 3-level hint ladder.

> **Hard safety invariant:** Cloned repositories are **never executed**—only read, parsed, and pattern-matched inside a path-jailed workspace.

---

## Architecture

```text
+-----------------------+        HTTP + SSE         +----------------------------------+
|    Frontend (React)   | <-----------------------> |        Backend (FastAPI)         |
|  Vite + Tailwind +    |                           |  asyncio pipeline + EventBus     |
|  Mermaid + Monaco     |                           |  SQLite (WAL) + Path-Jailed FS   |
|     (Port 3000)       |                           |           (Port 8000)            |
+-----------------------+                           +----------------+-----------------+
                                                                     |
                                         OpenAI Agents SDK + LiteLLM | (Bedrock Converse / OpenAI)
                                                                     v
                  +--------------------------------------------------+----------------------------------+
                  |                                                                                     |
                  v                                                                                     v
      [1. Cartographer (Fast)] ---> [2. Parallel Specialists (Semaphore=3)] ---> [3. Synthesizer] ---> [4. ReportWriter]
                                       - SecurityAuditor                                                |
                                       - PerformanceScalabilityReviewer                                 v
                                       - DatabaseReviewer                                      [5. Tutor / CheckGrader /
                                       - ReliabilityReviewer                                       FixReviewer]
                                       - ArchitectureReviewer
```

---

## Quick Start (Docker)

```bash
cp .env.example .env
# Edit .env and paste AWS Bedrock credentials (or set MODEL_PROVIDER=openai + OPENAI_API_KEY)
docker compose up --build
```

Open **http://localhost:3000**.

---

## Local Development

### 1. Backend (Python 3.11+)

```bash
cp .env.example .env
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --port 8000
```

### 2. Frontend (Node 20+)

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** (Vite proxies `/api` to `http://localhost:8000`).

---

## Tool Catalog (`backend/app/tools/`)

| Group | Tool | Purpose |
|---|---|---|
| **FS (`fs_tools.py`)** | `list_tree` | Render filtered directory tree with per-file LOC and language |
| | `read_file` | Read 1-based numbered source lines inside `<file>` untrusted tags (max 400 lines) |
| | `search_code` | Regex search across indexed source files (`file:line: snippet`) |
| | `find_files` | Match filenames/paths by glob (`Dockerfile`, `*.sql`, `*.env*`, `*config*`) |
| | `file_stats` | Compute file LOC, byte size, function count, and cyclomatic complexity estimate |
| **Graph (`graph_tools.py`)** | `detect_languages` | Language -> file count and LOC summary |
| | `parse_manifests` | Extract dependencies & frameworks from npm, PyPI, Go, Cargo, Maven, Gradle, Bundler, Composer |
| | `build_import_graph` | Regex import extraction & resolution across 10+ languages, cached on `RepoContext` |
| | `graph_metrics` | Top fan-in, fan-out, and high-coupling god modules (`degree >= 12` or `LOC > 600`) |
| | `find_cycles` | Tarjan strongly connected components (`size > 1`) |
| | `module_view` | Collapse files into top-level modules (max 25) with inter-module edges |
| | `generate_mermaid` | Build `flowchart LR` highlighting risky modules, top 8 external packages, and dashed red cycles |
| | `find_entrypoints` | Detect server/CLI entrypoints, `Dockerfile` `CMD`/`ENTRYPOINT`, and start scripts |
| **Scanners (`scan_tools.py`)** | `scan_secrets` | Hardcoded keys/tokens/passwords, private keys, and committed `.env` files |
| | `scan_injection` | Dynamic SQL interpolation, `shell=True`/command execution, `eval`, unsafe deserialization |
| | `scan_authz` | Unprotected mutating routes, wildcard CORS, disabled TLS/CSRF, weak hashes (`MD5`/`SHA1`), JWT `none` |
| | `scan_blocking_calls` | Sync I/O in async/handlers, N+1 loop queries/awaits, unbounded `SELECT *` |
| | `scan_scalability` | In-memory session/cache state, local upload dirs, missing HTTP timeouts, hardcoded hosts |
| | `scan_db_usage` | ORM/SQL DDL inspection, missing migrations, raw SQL in controllers, unindexed `WHERE` candidates |
| | `scan_error_handling` | Bare `except:`, empty `catch`, swallowed promises, production `unwrap`/`panic`, ignored Go `err` |
| | `scan_config_infra` | Root-user/unpinned `Dockerfile`s, secrets in `ENV`/`ARG`, missing `.gitignore`/CI/README |
| | `complexity_hotspots` | Highest cyclomatic complexity and longest functions across languages |
| | `run_semgrep` | Run Semgrep `p/default` + `p/security-audit` when installed (skips silently otherwise) |
| **Meta (`meta_tools.py`)** | `git_history_stats` | Shallow commit count, contributors, last commit timestamp, and top 10 churn files |
| | `count_markers` | Count `TODO` / `FIXME` / `HACK` debt markers per file |
| | `test_coverage_signal` | Static ratio of test LOC to source LOC without running tests |
| | `dependency_risk` | Flag unpinned `*`/`latest` specs, deprecated/compromised packages, and dependency sprawl |
| **Findings (`findings_tools.py`)** | `record_finding` | Validate enums, attach redacted ±7-line snippet, store finding in SQLite, emit live SSE event |
| | `list_findings` | Return compact list of recorded findings for deduplication and ranking |
| | `merge_findings` | Remove duplicate findings while retaining the strongest entry |
| | `set_ranks` | Assign final priority ranks `1..N` (capped at 60) |
| | `save_report` | Persist executive summary, Mermaid flowchart, and stats JSON |
| | `save_ladder` | Store 3-level Socratic hint ladder and check question/answer key |
| | `grade_result` | Record `correct` / `partial` / `incorrect` verdict and Socratic feedback |

---

## Agent Roster (`backend/app/agents_def.py`)

| Agent | Tier | Role |
|---|---|---|
| **Cartographer** | Fast | Maps directory structure, languages, manifests, entrypoints, frameworks, and dependency graph |
| **SecurityAuditor** | Strong | Investigates secrets, injection vectors, authz/crypto weaknesses, Semgrep hits, and risky deps |
| **PerformanceScalabilityReviewer** | Strong | Identifies blocking calls, N+1 loops, unbounded queries, and stateful scaling bottlenecks |
| **DatabaseReviewer** | Strong | Audits SQL/ORM schemas, index coverage, migrations, and controller-layer query leakage |
| **ReliabilityReviewer** | Strong | Audits exception handling, container/CI hygiene, technical debt markers, and test coverage signals |
| **ArchitectureReviewer** | Strong | Analyzes circular dependencies, god modules, coupling metrics, and high-churn hotspots |
| **Synthesizer** | Strong | Merges duplicate findings across specialists and assigns global priority ranks `1..60` |
| **ReportWriter** | Strong | Generates the Mermaid module graph and writes the plain-English executive summary |
| **Tutor** | Strong | Crafts language-matched 3-level Socratic hint ladders (`Concept -> Approach -> Code`) + check question |
| **CheckGrader** | Fast | Grades conceptual check answers without leaking the answer key |
| **FixReviewer** | Strong | Reviews student code fixes Socratically and verifies resolution before marking `fixed` |
| **Orchestrator** | Strong | Optional manager-pattern agent wrapping Cartographer, specialists, Synthesizer, and ReportWriter as tools |
