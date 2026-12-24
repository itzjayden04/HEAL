"""Staff messages: channels, who sees what, priority order, search, replies and read state. The route tests need Postgres."""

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


NO_DB = not _db_available()


@pytest.fixture()
def client():
    if NO_DB:
        pytest.skip("no Postgres for tests")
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


def test_the_inbox_costs_the_same_however_full_it_is():
    """The inbox is polled, so names and patients are looked up together, not once per message. No database needed."""
    from datetime import datetime, timedelta, timezone

    from app import messages as M
    from app.models import Message, MessageGroup, Patient, User
    from tests.test_signoff import FakeDb

    now = datetime(2026, 12, 20, tzinfo=timezone.utc)

    def box(n):
        rows = [MessageGroup(id=7, name="Sepsis watch", members=["ed_nurse"]), User(id=1, username="ed_nurse", display_name="Nurse N")]
        for i in range(n):
            channel, target = [("group", "7"), ("personnel", "ed_nurse"), ("department", "ed"), ("general", None)][i % 4]
            rows.append(Patient(id=i, full_name=f"Patient {i}", mrn=f"M{i}"))
            rows.append(Message(id=100 + i, channel=channel, target=target, subject=f"s{i}", body="b", priority="normal", sender_name="HEAL",
                                patient_id=i, created_at=now, last_activity_at=now + timedelta(minutes=i)))
        db = FakeDb(*rows)
        return M.inbox(db, "ed_nurse", "ed_nurse", sort="oldest"), db.queries

    (few, a), (many, b) = box(4), box(40)
    assert a == b and len(many) == 40
    assert [m["where"] for m in few] == ["Sepsis watch", "Nurse N", "Emergency", "Everyone"]
    assert few[1]["patient"] == {"id": 1, "name": "Patient 1", "mrn": "M1"}


def test_a_chat_joins_everything_between_two_people(client):
    doc, pharm, ward = _as(client, "ed_physician"), _as(client, "pharmacist"), _as(client, "ward_nurse")
    send = lambda who, to, body, **more: client.post("/api/messages", headers=who, json={  # noqa: E731
        "channel": "personnel", "target": to, "subject": body[:40], "body": body, **more})
    first = send(doc, "pharmacist", "Is the ceftriaxone ready?", patient_id=1, card={"kind": "order", "id": 1})
    assert first.status_code == 201
    row = next(c for c in client.get("/api/messages/chats", headers=pharm).json() if c["key"] == "p:ed_physician")
    assert row["unread"] == 1 and row["last"] == "Is the ceftriaxone ready?"
    send(pharm, "ed_physician", "Ten minutes.")
    client.post(f"/api/messages/{first.json()['id']}/reply", headers=pharm, json={"body": "On its way."})
    said = client.get("/api/messages/chats/p:pharmacist", headers=doc).json()
    assert [m["body"] for m in said] == ["Is the ceftriaxone ready?", "Ten minutes.", "On its way."]
    assert said[0]["card"] == {"kind": "order", "id": 1} and said[0]["mine"] and not said[1]["mine"]
    # Opening it reads it, and nobody else can.
    assert next(c for c in client.get("/api/messages/chats", headers=doc).json() if c["key"] == "p:pharmacist")["unread"] == 0
    assert client.get("/api/messages/chats/p:pharmacist", headers=ward).json() == []
    assert send(doc, "pharmacist", "x", card={"kind": "password", "id": 1}).status_code == 422


def test_vitals_history_and_the_hospital_pulse(client):
    nurse, porter = _as(client, "ed_nurse"), _as(client, "housekeeping")
    assert client.get("/api/encounters/1/vitals", headers=nurse).json() == []  # nothing recorded by staff yet
    for hr in (110, 96):
        client.post("/api/encounters/1/vitals", headers=nurse, json={"vitals": {"hr": hr}})
    assert [x["vitals"]["hr"] for x in client.get("/api/encounters/1/vitals", headers=nurse).json()] == [110, 96]
    assert client.get("/api/encounters/1/vitals", headers=porter).status_code == 403
    pulse = client.get("/api/hospital/pulse", headers=nurse).json()
    assert len(pulse["arrivals"]) == len(pulse["discharges"]) == 24 and sum(pulse["arrivals"]) >= 9
