from app.agents.base import AgentContext, NotLive


class FixerAgent:
    name = "fixer"

    def run(self, ctx: AgentContext) -> dict:
        raise NotLive("Fixer", "a model API key and repository checkout")
