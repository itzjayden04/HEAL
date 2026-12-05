"""Staff messages: channels, who sees what, priority order, search, replies and read state. Needs Postgres."""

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

    with TestClient(app) as c:  # startup posts the first messages and groups
        yield c


def _as(c, role):
    r = c.post("/api/auth/login", json={"username": role, "password": role, "work_type": role})
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_channels_decide_who_sees_a_message(client):
    ed, ward, pharm = _as(client, "ed_nurse"), _as(client, "ward_nurse"), _as(client, "pharmacist")
    r = client.post("/api/messages", headers=pharm, json={"channel": "department", "target": "ed", "subject": "Morphine stock low",
                                                           "body": "Use the resus cupboard", "priority": "urgent"})
    assert r.status_code == 201
    mid = r.json()["id"]
    assert any(m["id"] == mid for m in client.get("/api/messages", headers=ed).json())
    assert not any(m["id"] == mid for m in client.get("/api/messages", headers=ward).json())
    assert client.get(f"/api/messages/{mid}", headers=ward).status_code == 404
    # Only leads broadcast to everyone.
    assert client.post("/api/messages", headers=ed, json={"channel": "general", "subject": "x"}).status_code == 403
    # A direct message reaches one person, and a reply goes back.
    dm = client.post("/api/messages", headers=ed, json={"channel": "personnel", "target": "pharmacist", "subject": "Dose check",
                                                         "priority": "critical"}).json()
    inbox = client.get("/api/messages", headers=pharm).json()
    assert inbox[0]["id"] == dm["id"] and inbox[0]["unread"], "critical sorts first and starts unread"
    assert client.get("/api/messages/summary", headers=pharm).json()["critical"] == 1
    client.post(f"/api/messages/{dm['id']}/reply", headers=pharm, json={"body": "Checked, fine"})
    back = next(m for m in client.get("/api/messages", headers=ed).json() if m["id"] == dm["id"])
    assert back["unread"] and back["replies"] == 1 and back["last_sender"] == "Pharmacist"


def test_search_sort_star_and_groups(client):
    ed = _as(client, "ed_nurse")
    hits = client.get("/api/messages?q=scanner", headers=ed).json()
    assert hits and all("scanner" in (m["subject"] + m["body"]).lower() for m in hits)
    rows = client.get("/api/messages?sort=oldest", headers=ed).json()
    assert [m["last_activity_at"] for m in rows] == sorted(m["last_activity_at"] for m in rows)
    first = rows[0]["id"]
    client.post(f"/api/messages/{first}/state", headers=ed, json={"starred": True})
    assert [m["id"] for m in client.get("/api/messages?box=starred", headers=ed).json()] == [first]
    d = client.get("/api/messages/directory", headers=ed).json()
    assert {"Resuscitation team", "Bed flow huddle"} <= {g["name"] for g in d["groups"]}
    g = client.post("/api/message-groups", headers=ed, json={"name": "Night shift ED", "members": ["ed_physician"]}).json()
    assert set(g["members"]) == {"ed_nurse", "ed_physician"}
    client.post("/api/messages", headers=ed, json={"channel": "group", "target": str(g["id"]), "subject": "Handover at 7"})
    doc = _as(client, "ed_physician")
    assert any(m["subject"] == "Handover at 7" for m in client.get(f"/api/messages?box=group:{g['id']}", headers=doc).json())
    assert not any(m["subject"] == "Handover at 7" for m in client.get("/api/messages", headers=_as(client, "porter")).json())
