"""SonarQube Web API client. Returns real analysis results only. Nothing here fabricates values.

Not exercised against a live server in this build's tests (they use a mocked transport).
"""

import httpx

from app.config import Settings

METRICS = "bugs,vulnerabilities,code_smells,security_hotspots,reliability_rating,security_rating,sqale_rating,new_coverage,new_duplicated_lines_density"
RATING = {"1.0": "A", "2.0": "B", "3.0": "C", "4.0": "D", "5.0": "E"}


class SonarNotConfigured(RuntimeError):
    pass


class SonarClient:
    def __init__(self, host: str, token: str, client: httpx.Client | None = None):
        self._http = client or httpx.Client(base_url=host.rstrip("/"), timeout=20, auth=(token, ""))

    @classmethod
    def from_settings(cls, s: Settings) -> "SonarClient":
        if not s.sonar_configured:
            raise SonarNotConfigured("SONAR_HOST_URL and SONAR_TOKEN are required")
        return cls(s.sonar_host_url, s.sonar_token)

    def _get(self, path: str, **params) -> dict:
        r = self._http.get(path, params=params)
        r.raise_for_status()
        return r.json()

    def analysis(self, project_key: str, branch: str) -> dict:
        gate = self._get("/api/qualitygates/project_status", projectKey=project_key, branch=branch)["projectStatus"]
        measures = {m["metric"]: m.get("value", m.get("period", {}).get("value")) for m in self._get("/api/measures/component", component=project_key, branch=branch, metricKeys=METRICS)["component"]["measures"]}
        issues = self._get("/api/issues/search", componentKeys=project_key, branch=branch, inNewCodePeriod="true", resolved="false", ps=50)["issues"]
        return {
            "source": "live",
            "projectKey": project_key,
            "branch": branch,
            "qualityGate": gate["status"],
            "conditions": [
                {"metric": c["metricKey"], "comparator": c.get("comparator"), "threshold": c.get("errorThreshold"), "actual": c.get("actualValue"), "status": c["status"]}
                for c in gate.get("conditions", [])
            ],
            "bugs": int(measures.get("bugs") or 0),
            "vulnerabilities": int(measures.get("vulnerabilities") or 0),
            "codeSmells": int(measures.get("code_smells") or 0),
            "securityHotspots": int(measures.get("security_hotspots") or 0),
            "reliability": RATING.get(str(measures.get("reliability_rating")), None),
            "security": RATING.get(str(measures.get("security_rating")), None),
            "maintainability": RATING.get(str(measures.get("sqale_rating")), None),
            "newIssues": [
                {"rule": i["rule"], "severity": i["severity"], "type": i["type"], "message": i["message"], "file": i["component"].split(":", 1)[-1], "line": i.get("line", 0)}
                for i in issues
            ],
        }

    def feedback_for_fixer(self, analysis: dict) -> str:
        """Condense failing findings into the Fixer's next-attempt input."""
        lines = [f'{i["rule"]} {i["file"]}:{i["line"]} {i["message"]}' for i in analysis["newIssues"]]
        failed = [c["metric"] for c in analysis["conditions"] if c["status"] == "ERROR"]
        return "Quality Gate failed on: " + ", ".join(failed) + ("\n" + "\n".join(lines) if lines else "")
