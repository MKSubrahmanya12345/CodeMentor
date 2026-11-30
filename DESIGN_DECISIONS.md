# Design Decisions

## Why a Job Queue (BullMQ + Redis)
- Static tools and multi-module LLM reviews take 1–5 minutes per repository and must never block HTTP request lifecycles.
- Decouples API ingestion responsiveness from heavy CPU/network work in background workers.
- Provides bounded concurrency (`concurrency: 2`), per-job timeouts (15m), and clean horizontal scaling of worker replicas.

## Why Server-Sent Events (SSE) Instead of WebSockets
- Analysis progress is strictly one-way (worker -> Redis pub/sub -> API -> browser), making full-duplex WebSockets unnecessary complexity.
- Native `EventSource` automatically reconnects on transient network drops and works cleanly over standard HTTP/proxies.
- On initial connect, the API emits the latest persisted database state immediately so late joiners never miss progress.

## Why Docker Isolation & Non-Execution
- Uploaded student repositories are untrusted input; the primary security invariant is that uploaded code is **never executed, imported, or installed** (`--ignore-scripts`, `core.hooksPath=/dev/null`).
- Defense in depth: the worker container runs as a non-root user with `read_only: true` root filesystem, `tmpfs` `/tmp`, `cap_drop: [ALL]`, `no-new-privileges:true`, and strict CPU/memory limits (`2 CPUs`, `2 GB`).
- All external analyzers (`eslint`, `semgrep`, `npm audit`) are invoked via `execFile` with explicit argument arrays, timeouts, and no shell interpolation.

## Why Static Tools First, Then LLM Review
- LLMs can miss deterministic vulnerability patterns or hallucinate line numbers, while SAST/AST tools lack architectural context.
- Running Babel AST checks, Tarjan cycle detection, ESLint (`security` + `n`), Semgrep, and `npm audit` first produces deterministic ground truth.
- Feeding tool findings and dependency fan-in/fan-out into each LLM module chunk lets Claude confirm, contextualize, and prioritize real issues instead of rediscovering syntax-level bugs.

## Why Structured JSON + Zod Validation
- Multi-stage prompt pipelines (module review -> synthesis -> hint ladder -> answer/fix grading) break quickly if free-form prose leaks into outputs.
- Enforcing strict `zod` schemas with automatic fence-stripping and a single error-correcting retry makes LLM calls predictable and type-safe end-to-end.

## Why a 3-Level Hint Ladder (Productive Struggle)
- Handing students a copy-paste patch teaches very little; learning science shows retention comes from *productive struggle* scaffolded by conceptual cues.
- Level 1 explains the concept + asks a check question, Level 2 outlines the strategy in plain English, and Level 3 (reference code) stays server-side locked until the student answers the check question or submits an honest code attempt.

## Why PostgreSQL (`pg` + Raw SQL)
- Entities (`projects`, `reports`, `flaws`, `hint_ladders`, `fix_progress`, `fix_attempts`) are naturally relational with strict foreign-key cascades and transactional writes.
- Parameterized raw SQL + a tiny startup migration runner avoids ORM magic while keeping schema constraints explicit.

## Why `@babel/parser` Over Native `tree-sitter`
- `@babel/parser` handles modern JS, JSX, TypeScript, and decorators out-of-the-box in pure JavaScript with `errorRecovery: true`.
- Eliminates native C++ `node-gyp` build friction across Docker architectures while extracting imports, exports, cyclomatic complexity, and dangerous call sites reliably.

## Known Limitations
- Supports JavaScript/TypeScript Node.js repositories only (caps at 400 source files and 60,000 LOC, prioritizing highest fan-in modules when truncated).
- Cross-file dataflow taint tracking is bounded by Semgrep's open rulesets and module-chunk token windows (~12k tokens per chunk).
- Single-user demo model without authentication or persistent workspace diffs after analysis completes.

## Numbers to Measure Later
- Median and p95 end-to-end analysis latency per 10,000 LOC across pipeline stages.
- Average Anthropic input/output token cost per analyzed repository and per Guided Fix session.
- Worker queue throughput (projects/hour) under concurrent submissions and precision/dismissal rate of reported flaws.
