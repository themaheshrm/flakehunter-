from app.agents.base import AgentContext, NotLive


class DiagnosisAgent:
    name = "diagnosis"

    def run(self, ctx: AgentContext) -> dict:
        raise NotLive("Diagnosis", "a model API key and run traces")
