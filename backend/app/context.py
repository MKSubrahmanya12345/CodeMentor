from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from .bus import EventBus, event_bus


@dataclass
class RepoContext:
    project_id: str
    root: Path
    files: list[dict[str, Any]] = field(default_factory=list)
    languages: dict[str, dict[str, int]] = field(default_factory=dict)
    truncated: bool = False
    graph: dict[str, Any] | None = None
    manifests: dict[str, Any] | None = None
    entrypoints: list[str] | None = None
    mermaid: str = ""
    current_agent: str = "system"
    grade: dict[str, str] | None = None
    bus: EventBus = field(default_factory=lambda: event_bus)


def safe_path(ctx: RepoContext, rel: str) -> Path:
    root_resolved = ctx.root.resolve()
    cleaned = (rel or ".").strip().lstrip("/\\")
    if "\x00" in cleaned:
        raise ValueError("Invalid null byte in path")

    candidate = root_resolved / cleaned
    resolved = candidate.resolve()

    if resolved != root_resolved and root_resolved not in resolved.parents:
        raise ValueError(f"Path '{rel}' escapes workspace root")

    return resolved
