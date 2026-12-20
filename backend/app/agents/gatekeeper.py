from app.agents.base import AgentContext, NotLive


class GatekeeperAgent:
    name = "gatekeeper"

    def run(self, ctx: AgentContext) -> dict:
        raise NotLive("Gatekeeper", "a sandboxed runner for validation and regression suites")
