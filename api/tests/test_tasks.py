"""Task List: quick add, shared to-do details, and per-person star and My Day. Needs Postgres."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app import hospital, tools  # noqa: E402,F401
from app.auth import ensure_accounts  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.seed import seed  # noqa: E402


def _db_available() -> bool:
    try:
        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_available(), reason="no Postgres for tests")


@pytest.fixture()
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as s:
        seed(s)
        hospital.sync(s)
    ensure_accounts()
    from app.main import app

    with TestClient(app) as c:
        yield c


def _as(c, role):
    r = c.post("/api/auth/login", json={"username": role, "password": role, "work_type": role})
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_quick_add_goes_to_own_team_or_another(client):
    ward = _as(client, "ward_nurse")
    r = client.post("/api/tasks", headers=ward, json={"title": "Check drip site bed 4", "priority": "urgent", "my_day": "2026-12-13"})
    assert r.status_code == 201, r.text
    t = r.json()
    assert t["assigned_role"] == "ward_nurse" and t["status"] == "pending" and t["tier"] == "T1"
    assert t["payload"]["priority"] == "urgent" and t["payload"]["my_day"] == {"ward_nurse": "2026-12-13"}
    other = client.post("/api/tasks", headers=ward, json={"title": "Porter to X-ray", "assigned_role": "porter"}).json()
    assert other["assigned_role"] == "porter"
    assert client.post("/api/tasks", headers=ward, json={"title": "x", "assigned_role": "nobody"}).status_code == 422
    assert client.post("/api/tasks", headers=ward, json={"title": "x", "priority": "someday"}).status_code == 422


def test_steps_and_note_belong_to_the_team_and_the_asker(client):
    ward, porter, pharm = _as(client, "ward_nurse"), _as(client, "porter"), _as(client, "pharmacist")
    t = client.post("/api/tasks", headers=ward, json={"title": "Porter to X-ray", "assigned_role": "porter"}).json()
    steps = [{"text": "Collect from bed 4", "done": True}, {"text": "Hand over at X-ray", "done": False}]
    r = client.patch(f"/api/tasks/{t['id']}", headers=porter, json={"steps": steps, "note": "Needs oxygen", "due_at": "2026-12-13T10:00:00Z"})
    assert r.status_code == 200, r.text
    assert r.json()["payload"]["steps"] == steps and r.json()["payload"]["note"] == "Needs oxygen"
    assert client.patch(f"/api/tasks/{t['id']}", headers=ward, json={"priority": "stat"}).status_code == 200  # the asker
    assert client.patch(f"/api/tasks/{t['id']}", headers=pharm, json={"note": "hi"}).status_code == 403  # a bystander
    cleared = client.patch(f"/api/tasks/{t['id']}", headers=porter, json={"clear_due": True}).json()
    assert "due_at" not in cleared["payload"] and cleared["payload"]["priority"] == "stat"
    done = client.patch(f"/api/tasks/{t['id']}", headers=porter, json={"status": "done"}).json()
    assert done["status"] == "done"


def test_star_and_my_day_are_personal(client):
    ward, pharm = _as(client, "ward_nurse"), _as(client, "pharmacist")
    t = client.post("/api/tasks", headers=ward, json={"title": "Reorder heparin"}).json()
    client.patch(f"/api/tasks/{t['id']}", headers=ward, json={"starred": True})
    r = client.patch(f"/api/tasks/{t['id']}", headers=pharm, json={"starred": True, "my_day": "2026-12-13"})
    assert r.status_code == 200  # anyone may star or plan a task, even one they cannot edit
    pl = r.json()["payload"]
    assert sorted(pl["starred_by"]) == ["pharmacist", "ward_nurse"] and pl["my_day"] == {"pharmacist": "2026-12-13"}
    pl = client.patch(f"/api/tasks/{t['id']}", headers=ward, json={"starred": False}).json()["payload"]
    assert pl["starred_by"] == ["pharmacist"]
    pl = client.patch(f"/api/tasks/{t['id']}", headers=pharm, json={"clear_my_day": True}).json()["payload"]
    assert pl["my_day"] == {}
