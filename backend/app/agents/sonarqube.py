from app.agents.base import AgentContext, NotLive


class SonarQubeQualityAgent:
    name = "sonarqube"

    def run(self, ctx: AgentContext) -> dict:
        raise NotLive("SonarQubeQuality", "SONAR_HOST_URL / SONAR_TOKEN and a scanner run on the fix branch")
