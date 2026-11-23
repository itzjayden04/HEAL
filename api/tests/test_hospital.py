"""Whole-hospital work types: every department's agent and tools. Needs Postgres like test_autonomy.py."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select, text  # noqa: E402

from app import hospital, tools  # noqa: E402,F401
from app.auth import ensure_admin  # noqa: E402
from app.autonomy import REGISTRY, run_tool  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import Agent, Approval, Bed, ClinicalNote, Encounter, Task  # noqa: E402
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
def db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as s:
        seed(s)
        yield s


def test_catalogue_is_complete():
    names = {r[0] for r in hospital.tool_rows()}
    built = {n for n in REGISTRY if not n.startswith("test.")}  # test_autonomy registers a fake tool
    assert names == built, "every listed tool is built, and every built tool is listed"
    for a in hospital.agent_rows():
        assert set(a[5]) <= names, a[0]
    groups = {r.group for r in hospital.ROLES}
    assert {"Doctors", "Nursing", "Diagnostics", "Pharmacy and allied health", "Operations"} <= groups
    assert len(hospital.ROLES) >= 40
    # No tool may control a machine: every tool is read, paperwork or suggest-only.
    assert {s.tier for s in REGISTRY.values()} <= {"T0", "T1", "T2"}


def test_sync_is_idempotent_and_keeps_kill_switch(db):
    a = db.scalar(select(Agent).where(Agent.name == "icu_agent"))
    a.enabled = False
    db.commit()
    assert hospital.sync(db) == {"tools": 0, "agents": 0, "work_types": 0}
    db.refresh(a)
    assert a.enabled is False


def _agent(db, name):
    return db.scalar(select(Agent).where(Agent.name == name))


def test_every_department_tool_runs_offline(db):
    """Each kit tool, run by the first agent that holds it, does its one job."""
    enc = db.scalar(select(Encounter).where(Encounter.department == "ward"))
    holders = {}
    for name, _, _, _, _, tl in hospital.agent_rows():
        for t in tl:
            holders.setdefault(t, name)
    for k in hospital.KIT:
        agent = _agent(db, holders[k.name])
        args = {"details": "Test details from the clinician"}
        if k.kind in ("note", "suggest"):
            args["encounter_id"] = enc.id
        r = run_tool(db, agent, k.name, **args)
        if k.kind in ("note", "doc"):
            n = db.get(ClinicalNote, r["note_id"])
            assert n.status == "draft" and n.department == k.dept and n.body
        elif k.kind == "request":
            t = db.get(Task, r["task_id"])
            assert t.department == k.to[0] and t.status == "pending"
        else:
            a = db.get(Approval, r["approval_id"])
            assert a.status == "pending" and a.required_role == k.approver


def test_reads_work(db):
    for name in ["tasks.worklist", "notes.my_drafts", "census.patients", "radiology.worklist", "lab.worklist",
                 "bloodbank.worklist", "ward.med_round", "beds.census", "housekeeping.cleaning_queue",
                 "infection.isolation_watch", "records.incomplete", "quality.overdue", "nursing.acuity"]:
        holder = next(a[0] for a in hospital.agent_rows() if name in a[5])
        args = {"department": "ward"} if name == "tasks.worklist" else {}
        assert run_tool(db, _agent(db, holder), name, **args) is not None, name
    # the fever / cough patient is flagged for isolation
    assert any("cough" in r["complaint"].lower() for r in run_tool(db, _agent(db, "infection_agent"), "infection.isolation_watch"))


def test_housekeeping_marks_a_bed_clean(db):
    b = db.scalar(select(Bed).where(Bed.status == "cleaning"))
    r = run_tool(db, _agent(db, "housekeeping_agent"), "housekeeping.mark_clean", bed_id=b.id)
    db.refresh(b)
    assert r["status"] == "free" and b.status == "free"


def _login(c, username, password, work_type=None):
    r = c.post("/api/auth/login", json={"username": username, "password": password, "work_type": work_type}).json()
    return {"Authorization": f"Bearer {r['token']}"}, r


def test_doctor_gets_own_agent_and_signs_own_suggestions(db):
    from app.main import app

    ensure_admin()
    with TestClient(app) as c:
        ah, _ = _login(c, "admin", "admin", "admin")
        assert c.post("/api/users", headers=ah, json={"username": "dr.lim", "display_name": "Dr. Lim Wei", "role": "physician",
                                                      "work_types": ["clinic_doctor"], "password": "secret1"}).status_code == 201
        h, first = _login(c, "dr.lim", "secret1")
        assert first["work_type"] is None and {w["role"] for w in first["work_types"]} == {"physician", "clinic_doctor"}
        assert c.get("/api/me/agent", headers=h).status_code == 409
        assert c.post("/api/auth/work-type", headers=h, json={"work_type": "radiologist"}).status_code == 403
        assert c.post("/api/auth/work-type", headers=h, json={"work_type": "physician"}).status_code == 200

        me = c.get("/api/me/agent", headers=h).json()
        assert me["name"] == "Lim's Physician (Medicine) agent"
        team = {a["name"]: a for a in me["team"]}
        assert set(team) == {"medicine_agent", "liaison"}
        tools_ = {t["name"]: t for t in team["medicine_agent"]["tools"]}
        assert {"medicine.ward_round", "lab.suggest_order", "pharmacy.suggest_dose"} <= set(tools_)
        assert tools_["medicine.ward_round"]["params"][0]["name"] == "encounter_id"

        # Not on the team: the surgeon's agent refuses to work for a physician.
        enc = db.scalar(select(Encounter).where(Encounter.department == "ward"))
        r = c.post("/api/agents/surgery_agent/tools/surgery.op_note", headers=h, json={"args": {"encounter_id": enc.id}})
        assert r.status_code == 403

        # A physician's lab suggestion waits for the physician, not the ED.
        r = c.post("/api/agents/medicine_agent/tools/lab.suggest_order", headers=h,
                   json={"args": {"encounter_id": enc.id, "details": "FBC, renal profile, CRP"}})
        assert r.status_code == 200, r.text
        aid = r.json()["result"]["approval_id"]
        assert db.get(Approval, aid).required_role == "physician"
        assert c.post(f"/api/approvals/{aid}/approve", headers=h, json={}).status_code == 200
        lab = c.get("/api/agents/lab_agent/tools/lab.worklist", headers=h)  # GET is not the run route
        assert lab.status_code in (404, 405)
        # The approved suggestion is filed in the visit's folder as a signed document.
        folder = c.get(f"/api/encounters/{enc.id}/folder", headers=h).json()
        orders = next(b for b in folder["branches"] if b["key"] == "orders")
        assert orders["leaves"] and orders["leaves"][0]["status"] == "approved"
        assert db.scalar(select(ClinicalNote).where(ClinicalNote.kind == "suggest_order", ClinicalNote.status == "signed"))

        # Ward round note: drafted for the doctor, signed by the doctor.
        r = c.post("/api/agents/medicine_agent/tools/medicine.ward_round", headers=h,
                   json={"args": {"encounter_id": enc.id, "details": "Feels better, afebrile overnight"}}).json()["result"]
        drafts = c.post("/api/agents/medicine_agent/tools/notes.my_drafts", headers=h, json={"args": {}}).json()["result"]
        assert any(d["note_id"] == r["note_id"] for d in drafts)
        assert c.post(f"/api/notes/{r['note_id']}/sign", headers=h, json={}).json()["status"] == "signed"
