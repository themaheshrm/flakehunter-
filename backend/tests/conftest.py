import pytest

from app.config import Settings


@pytest.fixture
def db_url(tmp_path):
    return f"sqlite:///{tmp_path / 'test.db'}"


@pytest.fixture
def settings(db_url):
    return Settings(database_url=db_url, cors_origins="http://localhost:5173")
