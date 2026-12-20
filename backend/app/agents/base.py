"""Agent interfaces for live execution.

The browser build replays these agents with a scripted simulation. These classes
define the contract a live runtime implements. Their `run` methods raise until a
sandboxed test runner and model client are wired in, so nothing can quietly
pretend to be a real agent.
"""

from dataclasses import dataclass, field
from typing import Any, Protocol


@dataclass
class AgentContext:
    execution_id: str
    repo_full_name: str
    branch: str
    test_id: str
    attempt: int = 0
    feedback: str | None = None
    state: dict[str, Any] = field(default_factory=dict)


class Agent(Protocol):
    name: str

    def run(self, ctx: AgentContext) -> dict[str, Any]: ...


class NotLive(NotImplementedError):
    def __init__(self, agent: str, needs: str):
        super().__init__(f"{agent} agent is not live in this build: requires {needs}")
