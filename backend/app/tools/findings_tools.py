import json
import uuid
from typing import Literal
from pydantic import BaseModel, ValidationError
from agents import RunContextWrapper, function_tool
from ..config import cap_output, redact_secrets
from ..context import RepoContext, safe_path
from ..db import (
    delete_findings_by_ids,
    execute_write,
    get_finding,
    insert_finding,
    list_project_findings,
    rank_project_findings,
    upsert_ladder,
    upsert_report,
)
from .graph_tools import generate_mermaid_diagram

CategoryLiteral = Literal[
    "security",
    "performance",
    "scalability",
    "db_design",
    "error_handling",
    "architecture",
    "maintainability",
]
SeverityLiteral = Literal["critical", "high", "medium", "low"]
VerdictLiteral = Literal["correct", "partial", "incorrect"]


class _FindingInput(BaseModel):
    file: str
    line: int
    category: CategoryLiteral
    severity: SeverityLiteral
    issue: str
    why: str
    hint: str
    evidence: str


class _GradeInput(BaseModel):
    verdict: VerdictLiteral
    feedback: str


def _extract_snippet(rctx: RepoContext, rel_file: str, line: int) -> tuple[int, str | None]:
    try:
        resolved = safe_path(rctx, rel_file)
        if not resolved.is_file():
            return max(1, line), None
        if resolved.name == ".env" or (
            resolved.name.startswith(".env.")
            and not resolved.name.endswith((".example", ".sample", ".template"))
        ):
            return 1, "# Live .env file contents redacted"

        lines = resolved.read_text(encoding="utf-8", errors="replace").splitlines()
        if not lines:
            return 1, None
        clamped = max(1, min(len(lines), int(line)))
        start_idx = max(0, clamped - 1 - 7)
        end_idx = min(len(lines), clamped - 1 + 8)
        raw_snippet = "\n".join(lines[start_idx:end_idx])
        return clamped, redact_secrets(raw_snippet)
    except Exception:
        return max(1, int(line or 1)), None


@function_tool
def record_finding(
    ctx: RunContextWrapper[RepoContext],
    file: str,
    line: int,
    category: str,
    severity: str,
    issue: str,
    why: str,
    hint: str,
    evidence: str,
) -> str:
    """Record a verified code/architecture finding into SQLite and stream it to the live feed."""
    rctx = ctx.context
    try:
        validated = _FindingInput(
            file=file.strip(),
            line=max(1, int(line)),
            category=category.strip().lower(),  # type: ignore[arg-type]
            severity=severity.strip().lower(),  # type: ignore[arg-type]
            issue=issue.strip(),
            why=why.strip(),
            hint=hint.strip(),
            evidence=evidence.strip(),
        )
    except ValidationError as exc:
        return f"Validation error in record_finding: {exc}"

    clamped_line, snippet = _extract_snippet(rctx, validated.file, validated.line)
    finding_id = str(uuid.uuid4())
    agent_name = rctx.current_agent or "reviewer"

    insert_finding(
        finding_id=finding_id,
        project_id=rctx.project_id,
        agent=agent_name,
        file=validated.file,
        line=clamped_line,
        category=validated.category,
        severity=validated.severity,
        issue=redact_secrets(validated.issue),
        why=redact_secrets(validated.why),
        hint=redact_secrets(validated.hint),
        evidence=redact_secrets(validated.evidence),
        snippet=snippet,
    )

    rctx.bus.publish(
        rctx.project_id,
        "finding",
        f"[{validated.severity.upper()}] {validated.file}:{clamped_line} — {validated.issue}",
        agent=agent_name,
    )
    return "recorded"


@function_tool
def list_findings(ctx: RunContextWrapper[RepoContext], category: str = "") -> str:
    """List recorded findings for this project (optionally filtered by category) so duplicates can be merged."""
    rctx = ctx.context
    rows = list_project_findings(rctx.project_id, category.strip().lower())
    compact = [
        {
            "id": r["id"],
            "rank": r["rank"],
            "agent": r["agent"],
            "severity": r["severity"],
            "category": r["category"],
            "file": r["file"],
            "line": r["line"],
            "issue": r["issue"],
        }
        for r in rows
    ]
    return cap_output(json.dumps(compact, indent=2))


@function_tool
def merge_findings(
    ctx: RunContextWrapper[RepoContext],
    keep_id: str,
    drop_ids_json: str,
) -> str:
    """Deduplicate findings by keeping keep_id and deleting duplicate IDs passed as a JSON array in drop_ids_json."""
    rctx = ctx.context
    kept = get_finding(keep_id.strip())
    if not kept or kept["project_id"] != rctx.project_id:
        return f"keep_id '{keep_id}' not found."

    try:
        parsed = json.loads(drop_ids_json)
        drop_ids = [str(x).strip() for x in parsed if str(x).strip() and str(x).strip() != keep_id.strip()]
    except json.JSONDecodeError as exc:
        return f"Invalid drop_ids_json: {exc}"

    deleted = delete_findings_by_ids(rctx.project_id, drop_ids)
    return f"Merged duplicates: kept {keep_id}, deleted {deleted} duplicate finding(s)."


@function_tool
def set_ranks(ctx: RunContextWrapper[RepoContext], ordered_ids_json: str) -> str:
    """Assign ranks 1..N to project findings in priority order (caps at 60 findings)."""
    rctx = ctx.context
    try:
        parsed = json.loads(ordered_ids_json)
        if not isinstance(parsed, list):
            return "ordered_ids_json must be a JSON array of finding IDs."
        ordered_ids = [str(x).strip() for x in parsed if str(x).strip()]
    except json.JSONDecodeError as exc:
        return f"Invalid ordered_ids_json: {exc}"

    count = rank_project_findings(rctx.project_id, ordered_ids, cap=60)
    return f"Ranked {count} findings."


@function_tool
def save_report(ctx: RunContextWrapper[RepoContext], summary: str, stats_json: str) -> str:
    """Persist the final executive summary, Mermaid diagram (from context), and stats JSON to SQLite."""
    rctx = ctx.context
    if not rctx.mermaid:
        generate_mermaid_diagram(rctx)

    try:
        stats = json.loads(stats_json) if stats_json else {}
        if not isinstance(stats, dict):
            stats = {}
    except json.JSONDecodeError:
        stats = {}

    findings = list_project_findings(rctx.project_id)
    by_sev = {"critical": 0, "high": 0, "medium": 0, "low": 0}
    by_cat: dict[str, int] = {}
    for f in findings:
        by_sev[f["severity"]] = by_sev.get(f["severity"], 0) + 1
        by_cat[f["category"]] = by_cat.get(f["category"], 0) + 1

    stats.setdefault("files", len(rctx.files))
    stats.setdefault("loc", sum(f["loc"] for f in rctx.files))
    stats.setdefault("languages", rctx.languages)
    stats.setdefault("cycles", len((rctx.graph or {}).get("cycles", [])))
    stats["bySeverity"] = by_sev
    stats["byCategory"] = by_cat
    if rctx.truncated:
        stats["truncated"] = True

    upsert_report(rctx.project_id, redact_secrets(summary.strip()), rctx.mermaid, stats)
    return "report_saved"


@function_tool
def save_ladder(
    ctx: RunContextWrapper[RepoContext],
    finding_id: str,
    l1_concept: str,
    l2_approach: str,
    l3_code: str,
    check_question: str,
    check_key: str,
) -> str:
    """Save the 3-level Socratic hint ladder and concept check question/key for a finding."""
    finding = get_finding(finding_id.strip())
    if not finding:
        return f"Error: finding '{finding_id}' does not exist."

    upsert_ladder(
        finding_id=finding["id"],
        l1_concept=redact_secrets(l1_concept.strip()),
        l2_approach=redact_secrets(l2_approach.strip()),
        l3_code=redact_secrets(l3_code.strip()),
        check_question=redact_secrets(check_question.strip()),
        check_key=redact_secrets(check_key.strip()),
    )
    execute_write(
        "INSERT OR IGNORE INTO fix_progress (finding_id, current_level, l3_unlocked, status) VALUES (?, 1, 0, 'open')",
        (finding["id"],),
    )
    return "ladder_saved"


@function_tool
def grade_result(ctx: RunContextWrapper[RepoContext], verdict: str, feedback: str) -> str:
    """Store the grading verdict ('correct' | 'partial' | 'incorrect') and Socratic feedback into context."""
    try:
        validated = _GradeInput(
            verdict=verdict.strip().lower(),  # type: ignore[arg-type]
            feedback=feedback.strip(),
        )
    except ValidationError as exc:
        return f"Invalid grade_result arguments: {exc}"

    ctx.context.grade = {
        "verdict": validated.verdict,
        "feedback": redact_secrets(validated.feedback),
    }
    return "graded"
