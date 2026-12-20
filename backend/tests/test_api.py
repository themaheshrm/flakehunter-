from fastapi.testclient import TestClient

from app.main import create_app


def test_health_reports_unconfigured_integrations(settings):
    with TestClient(create_app(settings)) as c:
        body = c.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["database"]["connected"] is True
    assert body["integrations"]["github"]["configured"] is False
    assert body["integrations"]["sonarqube"]["configured"] is False
    assert body["runner"]["available"] is False


def test_execution_checkpoint_roundtrip_and_restart(settings):
    with TestClient(create_app(settings)) as c:
        assert c.post("/api/executions", json={"id": "ex9", "repo_id": "r", "test_id": "t"}).status_code == 201
        r = c.post("/api/executions/ex9/checkpoints", json={"stage": "gatekeeper", "step_index": 4, "attempt": 1, "snapshot": {"runs": 60}})
        assert r.status_code == 201 and r.json()["sequence"] == 1
        assert c.post("/api/executions/nope/checkpoints", json={"stage": "x", "step_index": 0, "snapshot": {}}).status_code == 404

    # New app instance on the same database = process restart.
    with TestClient(create_app(settings)) as c:
        body = c.get("/api/executions/ex9").json()
        assert body["status"] == "interrupted"
        assert body["latest_snapshot"] == {"runs": 60}
        assert c.get("/api/executions/resumable/list").json()["ids"] == ["ex9"]
