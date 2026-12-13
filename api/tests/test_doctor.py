"""Doctors' diagnosis and prescription comparison. Needs Postgres like the other API tests."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from sqlalchemy import select, text  # noqa: E402

from app import hospital, tools  # noqa: E402,F401
from app.autonomy import run_tool  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.doctor import BY_KEY, rank  # noqa: E402
from app.models import Agent, Approval, ClinicalNote, Encounter, Patient  # noqa: E402
from app.seed import seed  # noqa: E402


def _db_available() -> bool:
    try:
        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:
        return False


@pytest.fixture()
def db():
    if not _db_available():
        pytest.skip("no Postgres for tests")
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as s:
        seed(s)
        hospital.sync(s)
        yield s


def test_ranking_follows_the_findings():
    p = BY_KEY["chest_pain"]
    top = rank(p, {"Central, crushing pain", "Sweating", "Troponin raised"})[0]
    assert top["name"] == "Acute coronary syndrome" and top["cant_miss"]
    assert rank(p, {"Tearing pain to the back", "Unequal arm blood pressures"})[0]["name"] == "Aortic dissection"


def test_every_doctor_has_both_features():
    from app.assistants import assistant_manifest

    for r in hospital.ROLES:
        specials = {f.get("special") for f in assistant_manifest(r.role)["features"]}
        assert ({"diagnosis", "prescription"} <= specials) == (r.group == "Doctors"), r.role


def _enc(db, name):
    p = db.scalar(select(Patient).where(Patient.full_name == name))
    return db.scalar(select(Encounter).where(Encounter.patient_id == p.id)), p


def test_diagnosis_compare_agrees_differs_and_files(db):
    agent = db.scalar(select(Agent).where(Agent.name == "medicine_agent"))
    enc, _ = _enc(db, "Aiman Rahman")
    r = run_tool(db, agent, "doctor.diagnosis_compare", encounter_id=enc.id, presentation="chest_pain",
                 findings=["Central, crushing pain", "Radiates to arm or jaw", "Troponin raised"], my_diagnosis="Acute coronary syndrome")
    assert r["tone"] == "ok" and "note_id" not in r
    r = run_tool(db, agent, "doctor.diagnosis_compare", encounter_id=enc.id, presentation="chest_pain",
                 findings=["Tearing pain to the back", "Unequal arm blood pressures"], my_diagnosis="Musculoskeletal chest pain", file_note=True)
    assert r["tone"] == "warn" and "Aortic dissection" in r["cant_miss_not_listed"]
    assert db.get(ClinicalNote, r["note_id"]).status == "draft"


def test_prescription_checks_allergy_dose_and_sends_for_signature(db):
    agent = db.scalar(select(Agent).where(Agent.name == "medicine_agent"))
    enc, p = _enc(db, "Aiman Rahman")  # penicillin allergy
    r = run_tool(db, agent, "doctor.prescription_compare", encounter_id=enc.id, diagnosis="Pneumonia",
                 lines=[{"drug": "Amoxicillin", "dose": 500, "frequency": "every 8 h"}])
    assert r["lines"][0]["verdict"] == "block"
    with pytest.raises(Exception):
        run_tool(db, agent, "doctor.prescription_compare", encounter_id=enc.id, lines=[{"drug": "Amoxicillin", "dose": 500}], send=True)
    db.rollback()
    r = run_tool(db, agent, "doctor.prescription_compare", encounter_id=enc.id, diagnosis="Pneumonia",
                 lines=[{"drug": "Paracetamol PO", "dose": 2000, "frequency": "every 6 h"}, {"drug": "Ibuprofen", "dose": 400}, {"drug": "Enoxaparin", "dose": 80}])
    para = r["lines"][0]
    assert para["verdict"] == "block" and any("maximum" in f for f in para["flags"])
    assert any("bleeding" in a for a in r["across"])
    assert "Clarithromycin" in r["usual_not_prescribed"]
    sent = run_tool(db, agent, "doctor.prescription_compare", encounter_id=enc.id, lines=[{"drug": "Paracetamol PO", "dose": 1000, "frequency": "every 6 h"}], send=True)
    a = db.get(Approval, sent["approval_ids"][0])
    assert a.action == "medication_order" and a.status == "pending" and a.payload["dose"] == 1000


def test_several_presentations_rank_together():
    from app.doctor import merge
    p = merge(["chest_pain", "breathless"])
    names = [d.name for d in p.dx]
    assert names.count("Pulmonary embolism") == 1 and "Pneumonia" in names and "Acute coronary syndrome" in names
    pe = next(d for d in p.dx if d.name == "Pulmonary embolism")
    assert pe.features["Calf swelling"] == 3 and pe.features["Pleuritic pain"] == 2 and "CT pulmonary angiogram" in pe.tests
    assert "Wheeze" in p.symptoms and "Central, crushing pain" in p.symptoms and len(p.symptoms) == len(set(p.symptoms))
    r = rank(p, {"Pleuritic (worse on breathing in)", "Breathless", "Calf swelling", "Recent long journey or surgery"})
    assert r[0]["name"] == "Pulmonary embolism"


def test_diagnosis_compare_takes_several_presentations(db):
    agent = db.scalar(select(Agent).where(Agent.name == "medicine_agent"))
    enc, _ = _enc(db, "Aiman Rahman")
    r = run_tool(db, agent, "doctor.diagnosis_compare", encounter_id=enc.id, presentations=["chest_pain", "breathless"],
                 findings=["Calf swelling", "Pleuritic pain"], other_findings=["Recent flight from London"], onset="Hours",
                 my_diagnosis="Pulmonary embolism", file_note=True)
    assert r["presentation"] == "Chest pain with shortness of breath" and r["other_findings"] == ["Recent flight from London"]
    assert "Recent flight from London" in r["body"] and "onset: Hours" in r["body"]
