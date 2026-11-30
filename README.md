# CodeMentor

CodeMentor is a static architecture reviewer and Socratic tutor for JavaScript/TypeScript Node.js projects. Submit a public GitHub repository URL or upload a `.zip` archive to get:

1. **Interactive Module Architecture Diagram** (Mermaid) highlighting high-risk modules and circular dependencies.
2. **Severity-Ranked Flaws** combining deterministic AST/dependency graph checks, ESLint security rules, Semgrep SAST, `npm audit`, and module-by-module Claude reviews.
3. **Guided Fix Mode**: a 3-level Socratic hint ladder (**Concept &rarr; Approach &rarr; Reference Code**) where Level 3 unlocks only after answering a conceptual check question or attempting a fix in the Monaco editor.

> **Safety invariant:** Uploaded repositories are **never executed**—only read as text and statically parsed inside a hardened container.

---

## Architecture

```text
+-------------------+        HTTP / SSE         +-------------------+
|     Web (React)   | <-----------------------> |   API (Fastify)   |
| Vite + Monaco +   |                           | Zod + Rate Limit  |
| Mermaid (Port3000)|                           |    (Port 4000)    |
+-------------------+                           +---------+---------+
                                                          |
                                     +--------------------+--------------------+
                                     |                                         |
                                     v                                         v
                           +-------------------+                     +-------------------+
                           |   Redis 7         |                     |  PostgreSQL 16    |
                           | BullMQ + Pub/Sub  |                     | Projects, Flaws,  |
                           +---------+---------+                     | Ladders, Attempts |
                                     |                               +---------+---------+
                                     v                                         ^
                           +-------------------+                               |
                           |  Worker (Sandboxed| ------------------------------+
                           |  Non-root Docker) |
                           |  Ingest -> Babel  | ---> ESLint + Semgrep + npm audit
                           |  AST -> DepGraph  | ---> Anthropic Claude (JSON + Zod)
                           +-------------------+
```

---

## Quick Start (Docker)

```bash
cp .env.example .env
# Edit .env and set ANTHROPIC_API_KEY=sk-ant-...
docker compose up --build
```

Open **http://localhost:3000** in your browser.

---

## Local Development

Ensure PostgreSQL 16, Redis 7, and (optionally) Semgrep are running locally, configure `.env`, and run:

```bash
npm install
npm run build
npm run dev:api     # Fastify API on http://localhost:4000
npm run dev:worker  # BullMQ analysis worker
npm run dev:web     # Vite dev server on http://localhost:5173 (proxies /api -> :4000)
```

---

## API Reference

| Method | Path | Body / Notes | Response |
|---|---|---|---|
| `POST` | `/api/projects` | JSON `{ githubUrl }` or multipart `file` (`.zip`, max 25 MB) | `{ projectId }` |
| `GET` | `/api/projects/:id` | Poll current status | `{ id, status, stage, progress, error }` |
| `GET` | `/api/projects/:id/events` | Server-Sent Events stream | `progress`, `done`, `failed` events |
| `GET` | `/api/projects/:id/report` | `404` until `status = done` | `{ summary, mermaid, stats, flaws }` |
| `GET` | `/api/flaws/:id` | Generates ladder lazily if ranked > 15 | `{ flaw, progress, ladder }` (gated) |
| `POST` | `/api/flaws/:id/advance` | Advances `current_level` `1 -> 2` only | `{ progress, ladder }` |
| `POST` | `/api/flaws/:id/check-answer` | `{ answer }` — grades concept check | `{ attempt, progress, ladder }` |
| `POST` | `/api/flaws/:id/attempt` | `{ code }` — reviews fix & unlocks Level 3 | `{ attempt, progress, ladder }` |
| `GET` | `/api/flaws/:id/attempts` | Past check answers and code attempts | `FixAttempt[]` |

---

## Limitations

- **JS/TS Node.js repositories only**: projects without a `package.json` at the root or first-level workspace folder are rejected.
- **Repository size caps**: capped at 400 source files and 60,000 LOC (larger repos retain highest fan-in modules first and mark `stats.truncated = true`).
- **Static-only**: dynamic runtime behavior, live database schemas, and external service configurations are not executed or probed.
- **Demo scope**: single-user UUID links without user accounts.

---

## Concepts Used

- **AST (Abstract Syntax Tree)**: Parsing JS/TS code with `@babel/parser` into syntax trees to measure complexity and detect dangerous call patterns without running code.
- **SAST (Static Application Security Testing)**: Scanning source files with deterministic rule engines (Semgrep and `eslint-plugin-security`) to catch injection and secret flaws.
- **Dependency Graph**: Modeling relative module imports as a directed graph and running Tarjan's SCC algorithm to surface circular dependencies and high-coupling "god modules".
- **Structured Output**: Constraining LLM responses to strict JSON contracts validated at runtime with `zod` schemas and automatic retry-on-validation-error.
- **Prompt Chaining**: Feeding deterministic AST/SAST outputs into module-level review prompts, synthesizing ranked findings, and generating targeted summaries and hint ladders.
- **Socratic Prompting**: Guiding learners with conceptual explanations, check questions, and question-driven feedback while gating direct code answers behind active effort.
- **Sandboxing**: Isolating untrusted repository ingestion inside a non-root, read-only Docker container with dropped Linux capabilities, `execFile` subprocesses, and strict zip-slip/size guards.
- **SSE (Server-Sent Events)**: Streaming real-time pipeline stage updates from Redis pub/sub over a lightweight unidirectional HTTP connection.
- **Job Queue**: Offloading multi-minute repository analysis to BullMQ + Redis workers with bounded concurrency and job timeouts.
