from app.checkpoints import CheckpointStore
from app.db import init_db, make_engine, make_session_factory


def make_store(url):
    engine = make_engine(url)
    init_db(engine)
    return CheckpointStore(make_session_factory(engine)), engine


def test_save_and_load_in_order(db_url):
    store, _ = make_store(db_url)
    store.create_execution("ex1", "repo", "t1")
    store.save("ex1", stage="scout", step_index=0, attempt=0, snapshot={"runs": 0}, label="start")
    store.save("ex1", stage="diagnosis", step_index=1, attempt=0, snapshot={"runs": 100, "failures": 7})
    cps = store.history("ex1")
    assert [c.sequence for c in cps] == [1, 2]
    assert store.latest("ex1").snapshot == {"runs": 100, "failures": 7}


def test_unknown_execution_rejected(db_url):
    store, _ = make_store(db_url)
    try:
        store.save("missing", stage="scout", step_index=0, attempt=0, snapshot={})
    except KeyError:
        return
    raise AssertionError("expected KeyError")


def test_checkpoints_survive_process_restart(db_url):
    """Simulate a crash: drop the engine entirely, reopen the database, read back."""
    store, engine = make_store(db_url)
    store.create_execution("ex2", "repo", "t1")
    store.save("ex2", stage="fixer", step_index=3, attempt=1, snapshot={"attempts": [{"n": 1}]}, label="Before: Validate patch")
    engine.dispose()
    del store

    reopened, _ = make_store(db_url)
    assert reopened.get_status("ex2") == "running"
    interrupted = reopened.mark_interrupted_on_startup()
    assert interrupted == ["ex2"]
    assert reopened.get_status("ex2") == "interrupted"
    latest = reopened.latest("ex2")
    assert (latest.stage, latest.step_index, latest.attempt) == ("fixer", 3, 1)
    assert latest.snapshot == {"attempts": [{"n": 1}]}
    assert reopened.resumable() == ["ex2"]
