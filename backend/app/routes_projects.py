import asyncio
import json
import time
import uuid
from collections import defaultdict, deque
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse
from .bus import event_bus
from .clone import validate_repo_url
from .db import (
    create_project,
    get_project,
    get_repo_map,
    get_report,
    list_events,
    list_project_findings,
)
from .pipeline import run_project

router = APIRouter(prefix="/api", tags=["projects"])

_rate_buckets: dict[str, deque[float]] = defaultdict(deque)
_running_tasks: set[asyncio.Task] = set()
RATE_LIMIT_MAX = 10
RATE_LIMIT_WINDOW = 3600.0


class CreateProjectRequest(BaseModel):
    repoUrl: str = Field(..., min_length=8, max_length=500)


def _check_rate_limit(client_ip: str) -> None:
    now = time.monotonic()
    dq = _rate_buckets[client_ip]
    while dq and now - dq[0] > RATE_LIMIT_WINDOW:
        dq.popleft()
    if len(dq) >= RATE_LIMIT_MAX:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded: maximum 10 project analyses per hour per IP.",
        )
    dq.append(now)


@router.post("/projects", status_code=201)
async def create_project_endpoint(body: CreateProjectRequest, request: Request):
    client_ip = (request.client.host if request.client else None) or "unknown"
    _check_rate_limit(client_ip)

    try:
        clean_url, repo_name = validate_repo_url(body.repoUrl)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    project_id = str(uuid.uuid4())
    create_project(project_id, clean_url, repo_name)

    task = asyncio.create_task(run_project(project_id))
    _running_tasks.add(task)
    task.add_done_callback(_running_tasks.discard)

    return {"projectId": project_id}


@router.get("/projects/{project_id}")
async def get_project_endpoint(project_id: str):
    proj = get_project(project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    return {
        "id": proj["id"],
        "status": proj["status"],
        "stage": proj["stage"],
        "progress": proj["progress"],
        "error": proj["error"],
        "repo_name": proj["repo_name"],
        "repo_url": proj["repo_url"],
    }


@router.get("/projects/{project_id}/events")
async def stream_project_events(project_id: str, request: Request):
    proj = get_project(project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")

    async def event_generator():
        queue, unsubscribe = event_bus.subscribe(project_id)
        seen_ids: set[int] = set()
        try:
            history = list_events(project_id)
            latest_proj = get_project(project_id) or proj

            for ev in history:
                seen_ids.add(ev["id"])
                payload = {
                    **ev,
                    "stage": latest_proj["stage"],
                    "progress": latest_proj["progress"],
                }
                yield {"event": ev["type"], "data": json.dumps(payload)}

            if latest_proj["status"] == "done":
                if not history or history[-1]["type"] != "done":
                    yield {
                        "event": "done",
                        "data": json.dumps(
                            {
                                "type": "done",
                                "agent": "pipeline",
                                "message": "Analysis complete!",
                                "stage": "done",
                                "progress": 100,
                            }
                        ),
                    }
                return

            if latest_proj["status"] == "failed":
                err_text = latest_proj["error"] or "Analysis failed"
                if not history or history[-1]["type"] != "failed":
                    yield {
                        "event": "failed",
                        "data": json.dumps(
                            {
                                "type": "failed",
                                "agent": "pipeline",
                                "message": err_text,
                                "error": err_text,
                            }
                        ),
                    }
                return

            while True:
                if await request.is_disconnected():
                    break
                try:
                    item = await asyncio.wait_for(queue.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    continue

                ev_id = item.get("id")
                if isinstance(ev_id, int) and ev_id in seen_ids:
                    continue
                if isinstance(ev_id, int):
                    seen_ids.add(ev_id)

                if "progress" not in item or "stage" not in item:
                    snap = get_project(project_id)
                    if snap:
                        item.setdefault("stage", snap["stage"])
                        item.setdefault("progress", snap["progress"])

                yield {"event": item["type"], "data": json.dumps(item)}
                if item["type"] in {"done", "failed"}:
                    break
        finally:
            unsubscribe()

    return EventSourceResponse(
        event_generator(),
        ping=15,
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"},
    )


@router.get("/projects/{project_id}/report")
async def get_project_report_endpoint(project_id: str):
    proj = get_project(project_id)
    if not proj or proj["status"] != "done":
        raise HTTPException(status_code=404, detail="Report not ready or project not found")

    rep = get_report(project_id)
    if not rep:
        raise HTTPException(status_code=404, detail="Report not found")

    rmap = get_repo_map(project_id)
    raw_findings = list_project_findings(project_id)
    findings = [
        {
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
            "rank": f["rank"] or idx,
        }
        for idx, f in enumerate(raw_findings, start=1)
    ]

    return {
        "repo_name": proj["repo_name"],
        "repo_url": proj["repo_url"],
        "summary": rep["summary"],
        "mermaid": rep["mermaid"],
        "stats": rep["stats"],
        "repo_map": rmap,
        "findings": findings,
    }
