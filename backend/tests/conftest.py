import os
import tempfile
from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

# Configure test environment before importing app modules
_tmp_db_fd, _tmp_db_path = tempfile.mkstemp(suffix=".db")
os.close(_tmp_db_fd)
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db_path}"
os.environ["SECRET_KEY"] = "test-secret-key-for-flow-tracker-unit-tests-1234567890"
os.environ["ADMIN_BOOTSTRAP_EMAIL"] = "admin@test.local"
os.environ["ADMIN_BOOTSTRAP_PASSWORD"] = "TestAdminPass123!"

from app.core.config import get_settings  # noqa: E402

get_settings.cache_clear()

from app.db.base import Base  # noqa: E402
from app.db.session import get_db  # noqa: E402
from app.main import create_app  # noqa: E402
import app.models  # noqa: E402, F401
from app.services.bootstrap import ensure_bootstrap_data  # noqa: E402


def _client_generator(bootstrap_admin: bool) -> Generator[TestClient, None, None]:
    engine = create_engine(
        f"sqlite:///{_tmp_db_path}",
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def _fk_pragma(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)

    if bootstrap_admin:
        with TestingSessionLocal() as db:
            ensure_bootstrap_data(db)

    def override_get_db() -> Generator[Session, None, None]:
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app = create_app(bootstrap_on_startup=False)
    app.dependency_overrides[get_db] = override_get_db

    with TestClient(app) as test_client:
        yield test_client

    engine.dispose()


@pytest.fixture()
def client() -> Generator[TestClient, None, None]:
    yield from _client_generator(bootstrap_admin=True)


@pytest.fixture()
def empty_client() -> Generator[TestClient, None, None]:
    """A brand-new server: no admin exists yet, so the first-run setup is available."""
    yield from _client_generator(bootstrap_admin=False)


@pytest.fixture()
def admin_headers(client: TestClient) -> dict[str, str]:
    resp = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@test.local", "password": "TestAdminPass123!"},
    )
    assert resp.status_code == 200
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}
