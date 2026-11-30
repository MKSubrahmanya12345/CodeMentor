# Design Decisions

## 1. Why Multi-Agent Architecture with Parallel Specialists
- A single monolithic prompt cannot inspect hundreds of files across security, database modeling, performance, reliability, and module architecture without overflowing context windows or diluting attention.
- Splitting review into five domain-focused specialists (**SecurityAuditor**, **PerformanceScalabilityReviewer**, **DatabaseReviewer**, **ReliabilityReviewer**, **ArchitectureReviewer**) after a fast **Cartographer** pass gives each agent a sharp toolset and clear rubric.
- Running the five specialists via `asyncio.gather` behind `asyncio.Semaphore(3)` cuts wall-clock latency roughly 3x while respecting AWS Bedrock / LLM rate limits, and isolating each specialist in `try/except` ensures partial failures never abort the whole analysis.

## 2. Why Tools Return Deterministic Evidence Instead of the LLM Guessing
- LLMs hallucinate line numbers and miss subtle patterns when asked to read raw repositories unassisted.
- Deterministic scanners (`scan_injection`, `scan_secrets`, `build_import_graph`, `find_cycles`, `complexity_hotspots`, `run_semgrep`, `git_history_stats`) surface concrete `file:line` candidates first, and every specialist is instructed to call `read_file` to verify surrounding context before recording a finding.
- Every tool enforces a strict path jail (`safe_path`), wraps source lines in `<file path="...">` untrusted-data tags, redacts secret patterns, and caps responses at 12,000 characters.

## 3. Why Findings Are Written via Tool Calls Instead of `output_type` Structured Outputs
- Provider-specific JSON-schema `output_type` constraints behave inconsistently across AWS Bedrock Converse models and LiteLLM adapters, especially when combined with multi-turn tool calling.
- Having agents persist state explicitly via tools (`record_finding`, `merge_findings`, `set_ranks`, `save_report`, `save_ladder`, `grade_result`) validated by Pydantic v2 inside Python works identically across Bedrock Claude and OpenAI models—and streams findings to the UI in real time the instant each one is discovered.

## 4. Why AWS Bedrock Converse via LiteLLM (with OpenAI Switch)
- Bedrock's unified Converse API (`bedrock/converse/...` through `LitellmModel`) provides enterprise IAM/STS credential support without vendor lock-in.
- Pairing a fast model (`claude-haiku-4-5` / `gpt-4.1-mini`) for mapping and short-answer grading with a strong reasoning model (`claude-sonnet-4-5` / `gpt-4.1`) for specialist audits, synthesis, and Socratic code review balances accuracy and cost, switchable via a single `MODEL_PROVIDER` environment variable.

## 5. Why Server-Sent Events (SSE) + Persisted Event Log
- Agent activity streams strictly server-to-client (`stage`, `agent_start`, `tool_call`, `tool_result`, `finding`, `done`, `failed`), making SSE far simpler and more proxy-friendly than WebSockets.
- Persisting every event row in SQLite (`events` table) alongside the in-memory `EventBus` allows `/api/projects/{id}/events` to replay full history immediately on connect or page refresh before seamlessly switching to live streaming.

## 6. Why the 3-Level Socratic Hint Ladder
- Showing a ready-made code patch encourages copy-pasting without comprehension; learning science favors scaffolded *productive struggle*.
- Enforcing visibility server-side (`routes_fixes.py`) guarantees `l3_code` and `check_key` never leave the backend until the learner demonstrates conceptual understanding (`CheckGrader` verdict `correct`/`partial`) or submits a genuine code attempt (`FixReviewer`).

## 7. Why SQLite for the Demo & PostgreSQL Upgrade Path
- Stdlib `sqlite3` in WAL mode with zero external broker (`asyncio.create_task` + in-memory `EventBus`) lets RepoMind run anywhere as a single Python process with zero infrastructure dependencies.
- **PostgreSQL + Multi-Worker Upgrade Path:** All SQL is isolated in `backend/app/db.py` using standard relational tables and foreign keys. Scaling horizontally requires only swapping `sqlite3` for `asyncpg`/PostgreSQL, replacing `EventBus` queues with Redis Pub/Sub, and moving `asyncio.create_task(run_project(...))` onto a worker queue.

## 8. Known Limitations
- Regex-based multi-language import and complexity analysis approximates AST semantics and does not perform full cross-procedural compiler type resolution.
- Repositories larger than 300 MB are rejected, and repositories exceeding 600 files or 100,000 LOC are deterministically sampled across directories (`truncated = true`).
- Single-instance `asyncio` task runner: in-flight jobs do not resume automatically if the container restarts mid-run.

## 9. Numbers to Measure Later
- End-to-end wall-clock latency (p50/p95) per 10k LOC across Cartographer, parallel specialists, synthesis, and ladder generation.
- Token consumption and dollar cost per repository split between fast (`Cartographer`/`CheckGrader`) and strong (`Specialists`/`Tutor`) models.
- False-positive / merge ratio in `Synthesizer` (raw specialist findings vs. deduplicated findings).
- Guided Fix completion rate: fraction of opened findings where learners reach `verdict = correct` (`status = fixed`) before or after unlocking Level 3.
