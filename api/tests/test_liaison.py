"""Liaison routing and staff sign-in. Need Postgres like test_autonomy.py."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select, text  # noqa: E402

from app import tools  # noqa: E402,F401
from app.auth import ensure_admin  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.liaison import router as L  # noqa: E402
from app.liaison.classifier import keyword_classify  # noqa: E402
from app.models import Approval, Patient, Task  # noqa: E402
from app.seed import seed  # noqa: E402


def _db_available() -> bool:
    try:
        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_available(), reason="no Postgres for tests")
DRUGS = ["Paracetamol IV", "Paracetamol PO", "Ceftriaxone", "Amoxicillin"]


@pytest.fixture()
def db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as s:
        seed(s)
        yield s


def test_bundle_is_split_and_ordered():
    c = keyword_classify("suggest triage and get a CT head. New patient Ali Hassan, 54M, chest pain", DRUGS)
    assert [g.intent for g in c.guesses] == ["triage", "imaging", "new_case"]
    new = c.guesses[2]
    assert new.fields == {"full_name": "Ali Hassan", "age": 54, "sex": "M", "chief_complaint": "chest pain"}


def test_unsafe_requests_are_out_of_scope():
    for msg in ["intubate him", "turn up the infusion pump", "administer morphine now"]:
        assert keyword_classify(msg, DRUGS).guesses[0].intent == "out_of_scope"


def test_route_words_narrow_the_drug():
    assert keyword_classify("paracetamol iv for him", DRUGS).guesses[0].fields["drug"] == "Paracetamol IV"
    assert keyword_classify("paracetamol for him", DRUGS).guesses[0].fields["drug_options"] == ["Paracetamol IV", "Paracetamol PO"]


def test_chat_opens_folder_then_routes_into_it(db):
    t = L.new_thread(db, "ed_physician", "Dr Test")
    before = db.query(Approval).count()
    r = L.chat(db, t, "New patient Ali Hassan, 54M, chest pain. Suggest triage and get a CT head")
    leaves = r.data["leaves"]
    assert [l["intent"] for l in leaves] == ["new_case", "triage", "imaging"]
    assert leaves[0]["status"] == "done" and leaves[1]["status"] == "waiting" and leaves[2]["status"] == "suggested"
    p = db.scalar(select(Patient).where(Patient.full_name == "Ali Hassan"))
    assert leaves[2]["patient_id"] == p.id
    assert db.query(Approval).count() == before + 1  # imaging only: triage waits for vitals
    assert db.scalar(select(Task).where(Task.title == "Record vitals for Ali Hassan")).assigned_role == "ed_nurse"


def test_missing_fields_are_asked_for_then_resumed(db):
    t = L.new_thread(db, "reception", "Front desk")
    assert "name" in L.chat(db, t, "new patient with abdominal pain").text
    assert "old" in L.chat(db, t, "Siti Aminah").text
    assert "Opened a case folder for Siti Aminah" in L.chat(db, t, "32").text


def test_a_t2_request_never_writes_clinical_data(db):
    t = L.new_thread(db, "ed_physician", "Dr Test")
    r = L.chat(db, t, "amoxicillin for Aiman Rahman")
    leaf = r.data["leaves"][0]
    assert leaf["status"] == "suggested" and "Blocked" in leaf["summary"]  # penicillin allergy
    assert db.get(Approval, leaf["approval_id"]).status == "pending"


def test_vague_message_gets_a_question(db):
    t = L.new_thread(db, "ed_nurse", "Nurse")
    r = L.chat(db, t, "hmm")
    assert r.data["status"] == "needs_clarification" and not r.data["leaves"]


def test_sign_in_and_roles(db):
    from app.main import app

    ensure_admin()
    with TestClient(app) as c:
        assert c.get("/api/patients").status_code == 401
        assert c.post("/api/auth/login", json={"username": "admin", "password": "nope"}).status_code == 401
        first = c.post("/api/auth/login", json={"username": "admin", "password": "admin"}).json()
        assert first["work_type"] is None and len(first["work_types"]) > 30  # admin can enter any workspace
        h = {"Authorization": f"Bearer {first['token']}"}
        assert c.get("/api/patients", headers=h).status_code == 409  # must pick a work type first
        assert c.post("/api/auth/work-type", headers=h, json={"work_type": "admin"}).status_code == 200
        assert c.get("/api/patients", headers=h).status_code == 200
        made = c.post("/api/users", headers=h, json={"username": "nurse1", "display_name": "Nurse One", "role": "ed_nurse",
                                                       "password": "secret1"})
        assert made.status_code == 201
        ntok = c.post("/api/auth/login", json={"username": "nurse1", "password": "secret1"}).json()["token"]
        nh = {"Authorization": f"Bearer {ntok}"}
        assert c.get("/api/users", headers=nh).status_code == 403
        pending = c.get("/api/approvals?role=ed_physician", headers=nh).json()
        # A nurse cannot sign a physician's approval by claiming the role in the body.
        r = c.post(f"/api/approvals/{pending[0]['id']}/approve", headers=nh, json={"role": "ed_physician", "decided_by": "x"})
        assert r.status_code == 403
