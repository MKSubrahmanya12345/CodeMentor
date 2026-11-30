import json
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Any
from .config import DB_PATH

_db_lock = threading.RLock()
_conn: sqlite3.Connection | None = None


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_conn() -> sqlite3.Connection:
    global _conn
    with _db_lock:
        if _conn is None:
            DB_PATH.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=30.0)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA foreign_keys=ON;")
            _conn = conn
        return _conn


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    repo_url TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed')),
    stage TEXT NOT NULL,
    progress INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    repo_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    finished_at TEXT
);

CREATE TABLE IF NOT EXISTS repo_map (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    languages_json TEXT NOT NULL,
    primary_language TEXT NOT NULL,
    files INTEGER NOT NULL,
    loc INTEGER NOT NULL,
    manifests_json TEXT NOT NULL,
    entrypoints_json TEXT NOT NULL,
    frameworks_json TEXT NOT NULL,
    summary TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS findings (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    agent TEXT NOT NULL,
    file TEXT NOT NULL,
    line INTEGER NOT NULL,
    category TEXT NOT NULL CHECK (category IN (
        'security','performance','scalability','db_design','error_handling','architecture','maintainability'
    )),
    severity TEXT NOT NULL CHECK (severity IN ('critical','high','medium','low')),
    issue TEXT NOT NULL,
    why TEXT NOT NULL,
    hint TEXT NOT NULL,
    evidence TEXT NOT NULL,
    snippet TEXT,
    rank INTEGER NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_findings_project_rank ON findings(project_id, rank);

CREATE TABLE IF NOT EXISTS reports (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    summary TEXT NOT NULL,
    mermaid TEXT NOT NULL,
    stats_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ladders (
    finding_id TEXT PRIMARY KEY REFERENCES findings(id) ON DELETE CASCADE,
    l1_concept TEXT NOT NULL,
    l2_approach TEXT NOT NULL,
    l3_code TEXT NOT NULL,
    check_question TEXT NOT NULL,
    check_key TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fix_progress (
    finding_id TEXT PRIMARY KEY REFERENCES findings(id) ON DELETE CASCADE,
    current_level INTEGER NOT NULL DEFAULT 1,
    l3_unlocked INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open'
);

CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY,
    finding_id TEXT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('code','check_answer')),
    submission TEXT NOT NULL,
    verdict TEXT NOT NULL CHECK (verdict IN ('correct','partial','incorrect')),
    feedback TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    ts TEXT NOT NULL,
    type TEXT NOT NULL,
    agent TEXT,
    message TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_project_id ON events(project_id, id);
"""


def init_db() -> None:
    conn = get_conn()
    with _db_lock:
        conn.executescript(SCHEMA_SQL)
        conn.commit()


def execute_write(sql: str, params: tuple[Any, ...] = ()) -> int:
    conn = get_conn()
    with _db_lock:
        cur = conn.execute(sql, params)
        conn.commit()
        return int(cur.lastrowid or 0)


def fetch_one(sql: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
    conn = get_conn()
    with _db_lock:
        row = conn.execute(sql, params).fetchone()
        return dict(row) if row is not None else None


def fetch_all(sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
    conn = get_conn()
    with _db_lock:
        rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]


def create_project(project_id: str, repo_url: str, repo_name: str) -> None:
    execute_write(
        """
        INSERT INTO projects (id, repo_url, status, stage, progress, error, repo_name, created_at)
        VALUES (?, ?, 'queued', 'queued', 0, NULL, ?, ?)
        """,
        (project_id, repo_url, repo_name, utc_now()),
    )


def update_project_stage(project_id: str, stage: str, progress: int, status: str = "running") -> None:
    clamped = max(0, min(100, int(progress)))
    execute_write(
        "UPDATE projects SET status = ?, stage = ?, progress = ? WHERE id = ?",
        (status, stage, clamped, project_id),
    )


def mark_project_done(project_id: str) -> None:
    execute_write(
        "UPDATE projects SET status = 'done', stage = 'done', progress = 100, finished_at = ? WHERE id = ?",
        (utc_now(), project_id),
    )


def mark_project_failed(project_id: str, error_msg: str) -> None:
    execute_write(
        "UPDATE projects SET status = 'failed', error = ?, finished_at = ? WHERE id = ?",
        (error_msg[:500], utc_now(), project_id),
    )


def get_project(project_id: str) -> dict[str, Any] | None:
    return fetch_one(
        "SELECT id, repo_url, status, stage, progress, error, repo_name, created_at, finished_at FROM projects WHERE id = ?",
        (project_id,),
    )


def save_repo_map(
    project_id: str,
    languages: dict[str, Any],
    primary_language: str,
    files: int,
    loc: int,
    manifests: dict[str, Any],
    entrypoints: list[str],
    frameworks: list[str],
    summary: str,
) -> None:
    execute_write(
        """
        INSERT INTO repo_map
            (project_id, languages_json, primary_language, files, loc, manifests_json, entrypoints_json, frameworks_json, summary)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET
            languages_json = excluded.languages_json,
            primary_language = excluded.primary_language,
            files = excluded.files,
            loc = excluded.loc,
            manifests_json = excluded.manifests_json,
            entrypoints_json = excluded.entrypoints_json,
            frameworks_json = excluded.frameworks_json,
            summary = excluded.summary
        """,
        (
            project_id,
            json.dumps(languages),
            primary_language,
            files,
            loc,
            json.dumps(manifests),
            json.dumps(entrypoints),
            json.dumps(frameworks),
            summary,
        ),
    )


def get_repo_map(project_id: str) -> dict[str, Any] | None:
    row = fetch_one("SELECT * FROM repo_map WHERE project_id = ?", (project_id,))
    if not row:
        return None
    return {
        "project_id": row["project_id"],
        "languages": json.loads(row["languages_json"]),
        "primary_language": row["primary_language"],
        "files": row["files"],
        "loc": row["loc"],
        "manifests": json.loads(row["manifests_json"]),
        "entrypoints": json.loads(row["entrypoints_json"]),
        "frameworks": json.loads(row["frameworks_json"]),
        "summary": row["summary"],
    }


def insert_event(project_id: str, event_type: str, agent: str | None, message: str) -> dict[str, Any]:
    ts = utc_now()
    event_id = execute_write(
        "INSERT INTO events (project_id, ts, type, agent, message) VALUES (?, ?, ?, ?, ?)",
        (project_id, ts, event_type, agent or "", message),
    )
    return {
        "id": event_id,
        "project_id": project_id,
        "ts": ts,
        "type": event_type,
        "agent": agent or "",
        "message": message,
    }


def list_events(project_id: str, after_id: int = 0) -> list[dict[str, Any]]:
    return fetch_all(
        "SELECT id, project_id, ts, type, agent, message FROM events WHERE project_id = ? AND id > ? ORDER BY id ASC",
        (project_id, after_id),
    )


def insert_finding(
    finding_id: str,
    project_id: str,
    agent: str,
    file: str,
    line: int,
    category: str,
    severity: str,
    issue: str,
    why: str,
    hint: str,
    evidence: str,
    snippet: str | None,
) -> None:
    conn = get_conn()
    with _db_lock:
        conn.execute(
            """
            INSERT INTO findings
                (id, project_id, agent, file, line, category, severity, issue, why, hint, evidence, snippet, rank, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
            """,
            (
                finding_id,
                project_id,
                agent,
                file,
                line,
                category,
                severity,
                issue,
                why,
                hint,
                evidence,
                snippet,
                utc_now(),
            ),
        )
        conn.execute(
            "INSERT OR IGNORE INTO fix_progress (finding_id, current_level, l3_unlocked, status) VALUES (?, 1, 0, 'open')",
            (finding_id,),
        )
        conn.commit()


def list_project_findings(project_id: str, category: str = "") -> list[dict[str, Any]]:
    if category:
        return fetch_all(
            """
            SELECT * FROM findings
            WHERE project_id = ? AND category = ?
            ORDER BY CASE WHEN rank IS NULL THEN 999999 ELSE rank END ASC, created_at ASC
            """,
            (project_id, category),
        )
    return fetch_all(
        """
        SELECT * FROM findings
        WHERE project_id = ?
        ORDER BY CASE WHEN rank IS NULL THEN 999999 ELSE rank END ASC, created_at ASC
        """,
        (project_id,),
    )


def get_finding(finding_id: str) -> dict[str, Any] | None:
    return fetch_one("SELECT * FROM findings WHERE id = ?", (finding_id,))


def delete_findings_by_ids(project_id: str, ids: list[str]) -> int:
    if not ids:
        return 0
    placeholders = ",".join("?" for _ in ids)
    conn = get_conn()
    with _db_lock:
        cur = conn.execute(
            f"DELETE FROM findings WHERE project_id = ? AND id IN ({placeholders})",
            (project_id, *ids),
        )
        conn.commit()
        return cur.rowcount


def rank_project_findings(project_id: str, ordered_ids: list[str], cap: int = 60) -> int:
    existing = fetch_all("SELECT id, severity, category FROM findings WHERE project_id = ?", (project_id,))
    existing_map = {r["id"]: r for r in existing}

    seen: set[str] = set()
    final_order: list[str] = []
    for fid in ordered_ids:
        if fid in existing_map and fid not in seen:
            seen.add(fid)
            final_order.append(fid)

    # Append any unmentioned findings deterministically by severity & category
    sev_w = {"critical": 4, "high": 3, "medium": 2, "low": 1}
    cat_w = {"security": 5, "db_design": 4, "scalability": 3, "performance": 2}
    leftovers = [r for r in existing if r["id"] not in seen]
    leftovers.sort(
        key=lambda r: (-sev_w.get(r["severity"], 0), -cat_w.get(r["category"], 1))
    )
    for r in leftovers:
        final_order.append(r["id"])

    kept = final_order[:cap]
    dropped = final_order[cap:]

    conn = get_conn()
    with _db_lock:
        if dropped:
            placeholders = ",".join("?" for _ in dropped)
            conn.execute(
                f"DELETE FROM findings WHERE project_id = ? AND id IN ({placeholders})",
                (project_id, *dropped),
            )
        for idx, fid in enumerate(kept, start=1):
            conn.execute(
                "UPDATE findings SET rank = ? WHERE project_id = ? AND id = ?",
                (idx, project_id, fid),
            )
        conn.commit()
    return len(kept)


def upsert_report(project_id: str, summary: str, mermaid: str, stats: dict[str, Any]) -> None:
    execute_write(
        """
        INSERT INTO reports (project_id, summary, mermaid, stats_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET
            summary = excluded.summary,
            mermaid = excluded.mermaid,
            stats_json = excluded.stats_json
        """,
        (project_id, summary, mermaid, json.dumps(stats)),
    )


def get_report(project_id: str) -> dict[str, Any] | None:
    row = fetch_one("SELECT project_id, summary, mermaid, stats_json FROM reports WHERE project_id = ?", (project_id,))
    if not row:
        return None
    return {
        "project_id": row["project_id"],
        "summary": row["summary"],
        "mermaid": row["mermaid"],
        "stats": json.loads(row["stats_json"]),
    }


def upsert_ladder(
    finding_id: str,
    l1_concept: str,
    l2_approach: str,
    l3_code: str,
    check_question: str,
    check_key: str,
) -> None:
    execute_write(
        """
        INSERT INTO ladders (finding_id, l1_concept, l2_approach, l3_code, check_question, check_key)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(finding_id) DO UPDATE SET
            l1_concept = excluded.l1_concept,
            l2_approach = excluded.l2_approach,
            l3_code = excluded.l3_code,
            check_question = excluded.check_question,
            check_key = excluded.check_key
        """,
        (finding_id, l1_concept, l2_approach, l3_code, check_question, check_key),
    )


def get_ladder(finding_id: str) -> dict[str, Any] | None:
    return fetch_one("SELECT * FROM ladders WHERE finding_id = ?", (finding_id,))


def ensure_fix_progress(finding_id: str) -> dict[str, Any]:
    execute_write(
        "INSERT OR IGNORE INTO fix_progress (finding_id, current_level, l3_unlocked, status) VALUES (?, 1, 0, 'open')",
        (finding_id,),
    )
    row = fetch_one("SELECT * FROM fix_progress WHERE finding_id = ?", (finding_id,))
    assert row is not None
    return {
        "finding_id": row["finding_id"],
        "current_level": int(row["current_level"]),
        "l3_unlocked": bool(row["l3_unlocked"]),
        "status": row["status"],
    }


def advance_fix_level_to_two(finding_id: str) -> dict[str, Any]:
    ensure_fix_progress(finding_id)
    execute_write(
        "UPDATE fix_progress SET current_level = CASE WHEN current_level < 2 THEN 2 ELSE current_level END WHERE finding_id = ?",
        (finding_id,),
    )
    return ensure_fix_progress(finding_id)


def update_progress_after_check(finding_id: str, unlock_l3: bool) -> dict[str, Any]:
    ensure_fix_progress(finding_id)
    if unlock_l3:
        execute_write(
            """
            UPDATE fix_progress
            SET l3_unlocked = 1,
                current_level = 3,
                status = CASE WHEN status = 'open' THEN 'attempted' ELSE status END
            WHERE finding_id = ?
            """,
            (finding_id,),
        )
    else:
        execute_write(
            """
            UPDATE fix_progress
            SET status = CASE WHEN status = 'open' THEN 'attempted' ELSE status END
            WHERE finding_id = ?
            """,
            (finding_id,),
        )
    return ensure_fix_progress(finding_id)


def update_progress_after_code_attempt(finding_id: str, is_correct: bool) -> dict[str, Any]:
    ensure_fix_progress(finding_id)
    execute_write(
        """
        UPDATE fix_progress
        SET l3_unlocked = 1,
            current_level = 3,
            status = CASE
                WHEN ? THEN 'fixed'
                WHEN status = 'fixed' THEN 'fixed'
                ELSE 'attempted'
            END
        WHERE finding_id = ?
        """,
        (1 if is_correct else 0, finding_id),
    )
    return ensure_fix_progress(finding_id)


def insert_attempt(
    attempt_id: str,
    finding_id: str,
    kind: str,
    submission: str,
    verdict: str,
    feedback: str,
) -> dict[str, Any]:
    created_at = utc_now()
    execute_write(
        """
        INSERT INTO attempts (id, finding_id, kind, submission, verdict, feedback, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (attempt_id, finding_id, kind, submission, verdict, feedback, created_at),
    )
    return {
        "id": attempt_id,
        "finding_id": finding_id,
        "kind": kind,
        "submission": submission,
        "verdict": verdict,
        "feedback": feedback,
        "created_at": created_at,
    }


def list_attempts(finding_id: str) -> list[dict[str, Any]]:
    return fetch_all(
        "SELECT id, finding_id, kind, submission, verdict, feedback, created_at FROM attempts WHERE finding_id = ? ORDER BY created_at DESC",
        (finding_id,),
    )
