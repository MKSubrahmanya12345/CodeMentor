import asyncio
import threading
from typing import Any
from .config import redact_secrets
from .db import insert_event


class EventBus:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]]] = {}

    def publish(
        self,
        project_id: str,
        event_type: str,
        message: str,
        agent: str = "",
        extra: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        safe_msg = redact_secrets(message)
        stored = insert_event(project_id, event_type, agent, safe_msg)
        payload: dict[str, Any] = {**stored}
        if extra:
            payload.update(extra)

        with self._lock:
            subs = list(self._subscribers.get(project_id, ()))

        for loop, queue in subs:
            try:
                loop.call_soon_threadsafe(queue.put_nowait, payload)
            except RuntimeError:
                pass

        return payload

    def subscribe(self, project_id: str) -> tuple[asyncio.Queue[dict[str, Any]], callable]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        entry = (loop, queue)

        with self._lock:
            self._subscribers.setdefault(project_id, set()).add(entry)

        def unsubscribe() -> None:
            with self._lock:
                bucket = self._subscribers.get(project_id)
                if bucket and entry in bucket:
                    bucket.remove(entry)
                    if not bucket:
                        self._subscribers.pop(project_id, None)

        return queue, unsubscribe


event_bus = EventBus()
