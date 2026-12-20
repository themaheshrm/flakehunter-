from app.agents.base import AgentContext, NotLive


class ScoutAgent:
    name = "scout"

    def run(self, ctx: AgentContext) -> dict:
        raise NotLive("Scout", "a sandboxed test runner (repeated, order-randomized execution)")
