"""FlakeHunter API.

Run: uvicorn app.main:app --reload --port 8000   (the Vite dev server proxies /api here)
"""

from contextlib import asynccontextmanager
from typing import Any

from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.checkpoints import CheckpointStore
from app.config import Settings, get_settings
from app.db import init_db, make_engine, make_session_factory, ping

VERSION = "0.1.0"


class ExecutionIn(BaseModel):
    id: str
    repo_id: str
    test_id: str


class CheckpointIn(BaseModel):
    stage: str
    step_index: int
    attempt: int = 0
    label: str = ""
    snapshot: dict[str, Any]


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    engine = make_engine(settings.database_url)
    store = CheckpointStore(make_session_factory(engine))

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        init_db(engine)
        # Anything still "running" was cut off by the previous process exit.
        app.state.interrupted_on_start = store.mark_interrupted_on_startup()
        yield
        engine.dispose()

    app = FastAPI(title="FlakeHunter API", version=VERSION, lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()], allow_methods=["*"], allow_headers=["*"])
    api = APIRouter(prefix="/api")

    @api.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "version": VERSION,
            "database": {"connected": ping(engine), "driver": engine.dialect.name},
            "integrations": {
                "github": {"configured": settings.github_configured},
                "sonarqube": {"configured": settings.sonar_configured, "url": settings.sonar_host_url or None},
                "ai_model": {"configured": settings.model_configured, "model": settings.model_name if settings.model_configured else None},
            },
            # No sandboxed test runner ships in this build.
            "runner": {"available": False},
        }

    @api.post("/executions", status_code=201)
    def create_execution(body: ExecutionIn) -> dict:
        store.create_execution(body.id, body.repo_id, body.test_id)
        return {"id": body.id, "status": "running"}

    @api.post("/executions/{execution_id}/checkpoints", status_code=201)
    def save_checkpoint(execution_id: str, body: CheckpointIn) -> dict:
        try:
            cp = store.save(execution_id, stage=body.stage, step_index=body.step_index, attempt=body.attempt, snapshot=body.snapshot, label=body.label)
        except KeyError:
            raise HTTPException(404, "execution not found")
        return {"sequence": cp.sequence, "saved_at": cp.saved_at.isoformat()}

    @api.get("/executions/{execution_id}")
    def get_execution(execution_id: str) -> dict:
        status = store.get_status(execution_id)
        if status is None:
            raise HTTPException(404, "execution not found")
        cps = store.history(execution_id)
        return {
            "id": execution_id,
            "status": status,
            "checkpoints": [{"sequence": c.sequence, "stage": c.stage, "step_index": c.step_index, "attempt": c.attempt, "label": c.label, "saved_at": c.saved_at.isoformat()} for c in cps],
            "latest_snapshot": cps[-1].snapshot if cps else None,
        }

    @api.get("/executions/resumable/list")
    def resumable() -> dict:
        return {"ids": store.resumable()}

    app.include_router(api)
    app.state.store = store
    return app


app = create_app()
