from typing import Any
from agents import Agent, RunContextWrapper, RunHooks, Tool
from .context import RepoContext


class ActivityHooks(RunHooks[RepoContext]):
    async def on_agent_start(
        self,
        context: RunContextWrapper[RepoContext],
        agent: Agent[RepoContext],
    ) -> None:
        rctx = context.context
        rctx.current_agent = agent.name
        rctx.bus.publish(
            rctx.project_id,
            "agent_start",
            f"{agent.name} started exploring",
            agent=agent.name,
        )

    async def on_agent_end(
        self,
        context: RunContextWrapper[RepoContext],
        agent: Agent[RepoContext],
        output: Any,
    ) -> None:
        rctx = context.context
        rctx.bus.publish(
            rctx.project_id,
            "agent_end",
            f"{agent.name} completed",
            agent=agent.name,
        )

    async def on_tool_start(
        self,
        context: RunContextWrapper[RepoContext],
        agent: Agent[RepoContext],
        tool: Tool,
    ) -> None:
        rctx = context.context
        rctx.current_agent = agent.name
        rctx.bus.publish(
            rctx.project_id,
            "tool_call",
            f"{tool.name}()",
            agent=agent.name,
        )

    async def on_tool_end(
        self,
        context: RunContextWrapper[RepoContext],
        agent: Agent[RepoContext],
        tool: Tool,
        result: str,
    ) -> None:
        rctx = context.context
        preview = " ".join(str(result or "").split())[:120]
        rctx.bus.publish(
            rctx.project_id,
            "tool_result",
            f"{tool.name} -> {preview}",
            agent=agent.name,
        )
