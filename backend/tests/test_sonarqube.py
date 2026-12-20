import httpx

from app.integrations.sonarqube import SonarClient


def handler(request: httpx.Request) -> httpx.Response:
    p = request.url.path
    if p == "/api/qualitygates/project_status":
        return httpx.Response(200, json={"projectStatus": {"status": "ERROR", "conditions": [{"metricKey": "new_violations", "comparator": "GT", "errorThreshold": "0", "actualValue": "1", "status": "ERROR"}]}})
    if p == "/api/measures/component":
        return httpx.Response(200, json={"component": {"measures": [{"metric": "bugs", "value": "0"}, {"metric": "code_smells", "value": "1"}, {"metric": "reliability_rating", "value": "1.0"}]}})
    if p == "/api/issues/search":
        return httpx.Response(200, json={"issues": [{"rule": "python:S1172", "severity": "MAJOR", "type": "CODE_SMELL", "message": "Remove the unused function parameter", "component": "proj:tests/conftest.py", "line": 6}]})
    return httpx.Response(404)


def test_parses_analysis_and_builds_fixer_feedback():
    client = SonarClient("http://sonar.local", "t", client=httpx.Client(base_url="http://sonar.local", transport=httpx.MockTransport(handler)))
    a = client.analysis("proj", "fix-branch")
    assert a["qualityGate"] == "ERROR" and a["source"] == "live"
    assert a["codeSmells"] == 1 and a["reliability"] == "A"
    assert a["newIssues"][0]["file"] == "tests/conftest.py"
    fb = client.feedback_for_fixer(a)
    assert "new_violations" in fb and "python:S1172" in fb
