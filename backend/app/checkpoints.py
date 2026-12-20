"""Durable checkpoint store.

Each checkpoint is written in the same transaction that advances the execution's
stage pointer, so after a crash the execution row and its latest checkpoint are
always consistent. What this module does NOT do yet is drive agents: no worker
picks up interrupted executions and resumes them. That is deliberate. Recovery
is only claimed where it has been implemented and tested.
"""

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.models import Checkpoint, Execution, utcnow

ACTIVE = ("running", "paused")


@dataclass(frozen=True)
class CheckpointRecord:
    execution_id: str
    sequence: int
    stage: str
    step_index: int
    attempt: int
    label: str
    snapshot: dict[str, Any]
    saved_at: datetime


def _record(c: Checkpoint) -> CheckpointRecord:
    return CheckpointRecord(c.execution_id, c.sequence, c.stage, c.step_index, c.attempt, c.label, c.snapshot, c.saved_at)


class CheckpointStore:
    def __init__(self, session_factory: sessionmaker[Session]):
        self._sf = session_factory

    def create_execution(self, execution_id: str, repo_id: str, test_id: str) -> None:
        with self._sf.begin() as s:
            s.add(Execution(id=execution_id, repo_id=repo_id, test_id=test_id, status="running", stage="scout", step_index=0))

    def save(self, execution_id: str, *, stage: str, step_index: int, attempt: int, snapshot: dict[str, Any], label: str = "") -> CheckpointRecord:
        """Append a checkpoint and move the execution pointer atomically."""
        with self._sf.begin() as s:
            ex = s.get(Execution, execution_id, with_for_update=True)
            if ex is None:
                raise KeyError(execution_id)
            seq = (s.scalar(select(func.max(Checkpoint.sequence)).where(Checkpoint.execution_id == execution_id)) or 0) + 1
            cp = Checkpoint(execution_id=execution_id, sequence=seq, stage=stage, step_index=step_index, attempt=attempt, label=label, snapshot=snapshot, saved_at=utcnow())
            s.add(cp)
            ex.stage, ex.step_index, ex.attempt, ex.updated_at = stage, step_index, attempt, utcnow()
            s.flush()
            return _record(cp)

    def latest(self, execution_id: str) -> CheckpointRecord | None:
        with self._sf() as s:
            cp = s.scalars(select(Checkpoint).where(Checkpoint.execution_id == execution_id).order_by(Checkpoint.sequence.desc()).limit(1)).first()
            return _record(cp) if cp else None

    def history(self, execution_id: str) -> list[CheckpointRecord]:
        with self._sf() as s:
            return [_record(c) for c in s.scalars(select(Checkpoint).where(Checkpoint.execution_id == execution_id).order_by(Checkpoint.sequence))]

    def set_status(self, execution_id: str, status: str) -> None:
        with self._sf.begin() as s:
            s.execute(update(Execution).where(Execution.id == execution_id).values(status=status, updated_at=utcnow()))

    def get_status(self, execution_id: str) -> str | None:
        with self._sf() as s:
            ex = s.get(Execution, execution_id)
            return ex.status if ex else None

    def mark_interrupted_on_startup(self) -> list[str]:
        """On process start, any execution still 'running' was cut off by a restart."""
        with self._sf.begin() as s:
            ids = list(s.scalars(select(Execution.id).where(Execution.status == "running")))
            if ids:
                s.execute(update(Execution).where(Execution.id.in_(ids)).values(status="interrupted", updated_at=utcnow()))
            return ids

    def resumable(self) -> list[str]:
        with self._sf() as s:
            return list(s.scalars(select(Execution.id).where(Execution.status.in_(("interrupted", "stopped")))))
