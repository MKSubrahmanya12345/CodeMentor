import uuid
from typing import Any
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from .config import WORKSPACES_DIR
from .context import RepoContext
from .db import (
    advance_fix_level_to_two,
    ensure_fix_progress,
    get_finding,
    get_ladder,
    insert_attempt,
    list_attempts,
    update_progress_after_check,
    update_progress_after_code_attempt,
)
from .pipeline import (
    generate_ladder_with_tutor,
    grade_check_answer,
    review_code_attempt,
)

router = APIRouter(prefix="/api", tags=["fixes"])


class CheckAnswerRequest(BaseModel):
    answer: str = Field(..., min_length=1, max_length=4000)


class CodeAttemptRequest(BaseModel):
    code: str = Field(..., min_length=1, max_length=60000)


def _visible_ladder(ladder_row: dict[str, Any], progress: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {
        "l1_concept": ladder_row["l1_concept"],
        "check_question": ladder_row["check_question"],
    }
    if progress["current_level"] >= 2:
        out["l2_approach"] = ladder_row["l2_approach"]
    if progress["l3_unlocked"]:
        out["l3_code"] = ladder_row["l3_code"]
    return out


async def _ensure_ladder_for_finding(finding: dict[str, Any]) -> dict[str, Any]:
    existing = get_ladder(finding["id"])
    if existing:
        return existing
    placeholder_root = WORKSPACES_DIR / "_grading_sandbox"
    placeholder_root.mkdir(parents=True, exist_ok=True)
    ctx = RepoContext(project_id=finding["project_id"], root=placeholder_root)
    return await generate_ladder_with_tutor(ctx, finding, use_hooks=False)


def _serialize_finding(f: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": f["id"],
        "project_id": f["project_id"],
        "agent": f["agent"],
        "file": f["file"],
        "line": f["line"],
        "category": f["category"],
        "severity": f["severity"],
        "issue": f["issue"],
        "why": f["why"],
        "hint": f["hint"],
        "evidence": f["evidence"],
        "snippet": f["snippet"],
        "rank": f["rank"] or 1,
    }


@router.get("/findings/{finding_id}")
async def get_finding_detail_endpoint(finding_id: str):
    finding = get_finding(finding_id)
    if not finding:
        raise HTTPException(status_code=404, detail="Finding not found")

    progress = ensure_fix_progress(finding_id)
    ladder = await _ensure_ladder_for_finding(finding)
    return {
        "finding": _serialize_finding(finding),
        "progress": progress,
        "ladder": _visible_ladder(ladder, progress),
    }


@router.post("/findings/{finding_id}/advance")
async def advance_finding_level_endpoint(finding_id: str):
    finding = get_finding(finding_id)
    if not finding:
        raise HTTPException(status_code=404, detail="Finding not found")

    ladder = await _ensure_ladder_for_finding(finding)
    progress = advance_fix_level_to_two(finding_id)
    return {
        "progress": progress,
        "ladder": _visible_ladder(ladder, progress),
    }


@router.post("/findings/{finding_id}/check-answer")
async def check_answer_endpoint(finding_id: str, body: CheckAnswerRequest):
    finding = get_finding(finding_id)
    if not finding:
        raise HTTPException(status_code=404, detail="Finding not found")

    answer = body.answer.strip()
    if not answer:
        raise HTTPException(status_code=400, detail="Answer must not be empty")

    ladder = await _ensure_ladder_for_finding(finding)
    grade = await grade_check_answer(
        finding_id=finding_id,
        question=ladder["check_question"],
        key=ladder["check_key"],
        student_answer=answer,
    )

    attempt = insert_attempt(
        attempt_id=str(uuid.uuid4()),
        finding_id=finding_id,
        kind="check_answer",
        submission=answer,
        verdict=grade["verdict"],
        feedback=grade["feedback"],
    )

    unlock = grade["verdict"] in {"correct", "partial"}
    progress = update_progress_after_check(finding_id, unlock_l3=unlock)

    return {
        "attempt": attempt,
        "progress": progress,
        "ladder": _visible_ladder(ladder, progress),
    }


@router.post("/findings/{finding_id}/attempt")
async def submit_fix_attempt_endpoint(finding_id: str, body: CodeAttemptRequest):
    finding = get_finding(finding_id)
    if not finding:
        raise HTTPException(status_code=404, detail="Finding not found")

    if not body.code.strip():
        raise HTTPException(status_code=400, detail="Submitted code must not be empty")

    ladder = await _ensure_ladder_for_finding(finding)
    grade = await review_code_attempt(finding, body.code)

    attempt = insert_attempt(
        attempt_id=str(uuid.uuid4()),
        finding_id=finding_id,
        kind="code",
        submission=body.code,
        verdict=grade["verdict"],
        feedback=grade["feedback"],
    )

    progress = update_progress_after_code_attempt(
        finding_id,
        is_correct=(grade["verdict"] == "correct"),
    )

    return {
        "attempt": attempt,
        "progress": progress,
        "ladder": _visible_ladder(ladder, progress),
    }


@router.get("/findings/{finding_id}/attempts")
async def list_finding_attempts_endpoint(finding_id: str):
    finding = get_finding(finding_id)
    if not finding:
        raise HTTPException(status_code=404, detail="Finding not found")
    return list_attempts(finding_id)
