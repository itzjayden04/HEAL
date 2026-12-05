"""Role assistants: the catalogue, the deterministic calculators, and their autonomy tiers end to end."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from sqlalchemy import select, text  # noqa: E402

from app import hospital, tools  # noqa: E402,F401
from app.assistants import CATALOGUE, assistant_manifest  # noqa: E402
from app.autonomy import REGISTRY, run_tool  # noqa: E402
from app.calc import CALC_BY_NAME, CALCS  # noqa: E402

# ---------------------------------------------------------------- catalogue (no database)


def test_every_role_has_an_assistant_with_real_tools():
    nav_everyone = {"home", "agent", "notifications", "patient", "activity"}
    manifests = {r[0]: r[4] for r in hospital.manifest_rows()}
    for role in hospital.ROLES:
        a = manifests[role.role]["assistant"]
        assert a["mission"], role.role
        assert len(a["features"]) >= 5, role.role
        nav = {n["id"] for n in manifests[role.role]["nav"]}
        for f in a["features"]:
            assert f["tool"] or f["view"] or f.get("unavailable"), f
            if f["tool"]:
                assert f["tool"] in REGISTRY, f["tool"]
                if role.role != "admin":
                    assert f["tool"] in manifests[role.role]["tools"], (role.role, f["tool"])
            if f["view"] and role.role != "admin":
                assert f["view"] in nav | nav_everyone, (role.role, f["view"])


def test_image_features_run_a_model_or_say_unavailable():
    feats = [f for r in CATALOGUE for f in assistant_manifest(r)["features"] if "image_ai" in f]
    assert len(feats) >= 12
    for f in feats:
        if f["unavailable"]:
            assert not f["image_ai"]
        else:
            assert set(f["image_ai"]) <= {"chest", "wrist"} and f["tool"] == "radiology.ai_preread"
    assert {"ed_physician", "radiologist", "orthopaedic"} <= {f["id"].split(".")[0] for f in feats if not f["unavailable"]}


def test_clinical_suggestions_need_a_signature():
    for c in CALCS:
        if c.approver:
            assert REGISTRY[c.name].tier == "T2" and REGISTRY[c.name].approver_role == c.approver
    # every dose, plan or interpretation calculator is suggest-only
    for name in ("assist.induction_doses", "assist.block_planner", "assist.paeds_dehydration", "assist.neonatal_jaundice",
                 "assist.ctg_features", "assist.pph_risk", "assist.wean_readiness", "assist.renal_hepatic", "assist.uf_goal",
                 "assist.nutrition_targets", "assist.ciwa", "assist.cows"):
        assert REGISTRY[name].tier == "T2", name


def _sample(c):
    a = {}
    for q in c.fields:
        a[q.name] = {"int": 3, "float": 3.0, "bool": True, "text": "5, 5", "choice": q.options[0][0] if q.options else None}[q.type]
    return a


@pytest.mark.parametrize("c", CALCS, ids=[c.name for c in CALCS])
def test_every_calculator_answers(c):
    r = c.fn(_sample(c))
    assert r["band"] and r["tone"] in ("ok", "info", "warn", "critical") and isinstance(r["actions"], list)


def C(name, **a):
    return CALC_BY_NAME[name].fn(a)


def test_news2_matches_the_rcp_chart():
    r = C("assist.news2", rr=22, spo2=93, sbp=105, hr=115, temp=38.5, consciousness="A", oxygen=True)
    assert r["score"] == 10 and r["band"] == "High"
    assert C("assist.news2", rr=16, spo2=97, sbp=125, hr=70, temp=37.0, consciousness="A")["score"] == 0
    single = C("assist.news2", rr=16, spo2=97, sbp=125, hr=70, temp=37.0, consciousness="CVPU")
    assert single["score"] == 3 and "single parameter" in single["band"]


def test_sofa_and_weaning():
    r = C("assist.sofa", pf_ratio=180, ventilated=True, platelets=90, bilirubin=40, cardio="3", gcs=12, creatinine=200, previous_sofa=8)
    assert r["score"] == 14 and r["flags"][0].startswith("Rise of 2")
    # PaO2/FiO2 under 200 without ventilation scores 2, not 3
    assert C("assist.sofa", pf_ratio=150, platelets=200, bilirubin=10, cardio="0", gcs=15, creatinine=80)["score"] == 2
    w = C("assist.wean_readiness", rr=20, tidal_volume=400, pf_ratio=250, peep=5, fio2=35, rass=0, stable_circulation=True, good_cough=True)
    assert w["score"] == 50.0 and w["tone"] == "ok"
    assert C("assist.wean_readiness", rr=35, tidal_volume=250, pf_ratio=250, peep=5, fio2=35, rass=0)["tone"] == "warn"


def test_obstetric_rules():
    assert C("assist.ctg_features", baseline=140, variability="normal", decelerations="none")["band"] == "Normal"
    assert C("assist.ctg_features", baseline=165, variability="normal", decelerations="none")["band"] == "Suspicious"
    assert C("assist.ctg_features", baseline=165, variability="normal", decelerations="late_short")["band"] == "Pathological"
    assert C("assist.pph_risk", prior_cs=True)["band"] == "Medium risk"
    assert C("assist.pph_risk", prior_cs=True, multiple=True)["band"] == "High risk"
    pe = C("assist.pe_gdm_risk", nullip=True, age40=True)
    assert any("aspirin" in x for x in pe["actions"])
    assert not any("aspirin" in x for x in C("assist.pe_gdm_risk", nullip=True)["actions"])


def test_paediatric_rules():
    assert C("assist.paeds_fluids", weight_kg=25)["score"] == 65  # 40 + 20 + 5 mL/h
    b = C("assist.paeds_dehydration", weight_kg=10, age_months=14, restless=True, sunken_eyes=True)
    assert b["band"] == "Some dehydration" and "750 mL" in b["actions"][0]
    c = C("assist.paeds_dehydration", weight_kg=8, age_months=6, lethargic=True, pinch_very_slow=True)
    assert c["band"] == "Severe dehydration" and "1 hour" in c["actions"][0]
    j = C("assist.neonatal_jaundice", age_hours=48, bilirubin=260, gestation_weeks=39)
    assert j["band"] == "Above the phototherapy threshold" and "250" in j["breakdown"][0][1]
    assert C("assist.neonatal_jaundice", age_hours=48, bilirubin=200, gestation_weeks=35)["band"].startswith("Use the gestation")


def test_lab_rules():
    assert C("assist.westgard", mean=5, sd=0.1, values="5.25, 5.22")["band"] == "Reject run"
    assert C("assist.westgard", mean=5, sd=0.1, values="5.0, 5.05, 4.98")["band"] == "In control"
    held = C("assist.autovalidate", analyte="potassium", value=6.1, previous=4.2, haemolysed=True)
    assert held["band"].startswith("Hold") and len(held["flags"]) == 2
    assert C("assist.autovalidate", analyte="sodium", value=139, previous=137)["band"] == "OK to auto-release"


def test_dialysis_and_dosing_numbers():
    k = C("assist.dialysis_adequacy", pre_urea=25, post_urea=8, hours=4, uf_litres=2.5, post_weight=70)
    assert k["score"] == 1.35 and k["band"] == "Adequate"
    u = C("assist.uf_goal", pre_weight=74, dry_weight=70, hours=4)
    assert u["score"] == 14.3 and u["tone"] == "critical"
    r = C("assist.renal_hepatic", age=80, weight_kg=60, sex="F", creatinine=120)
    assert r["score"] == 31  # (140-80)*60*1.04/120
    blk = C("assist.block_planner", weight_kg=90, drug="bupivacaine", concentration=0.5)
    assert blk["score"] == 150  # capped


def test_triage_rules():
    assert C("assist.start_triage", walking=True)["band"] == "Minor (green)"
    assert C("assist.start_triage", breathing=True, rr=35)["band"] == "Immediate (red)"
    assert C("assist.start_triage", breathing=True, rr=20, radial_pulse=True, obeys=True)["band"] == "Delayed (yellow)"
    assert C("assist.mtp_trigger", sbp=85, hr=130)["band"] == "Activate MTP"


# ---------------------------------------------------------------- end to end (Postgres)
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import Agent, Approval, ClinicalNote, Encounter, Task  # noqa: E402
from app.seed import seed  # noqa: E402


def _db_available() -> bool:
    try:
        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:
        return False


db_only = pytest.mark.skipif(not _db_available(), reason="no Postgres for tests")


@pytest.fixture()
def db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as s:
        seed(s)
        yield s


def _agent(db, name):
    return db.scalar(select(Agent).where(Agent.name == name))


@db_only
def test_three_tiers_end_to_end(db):
    enc = db.scalar(select(Encounter).where(Encounter.department == "ward"))
    nurse = _agent(db, "ward_agent")
    # T0: fills blank answers from the chart and changes nothing
    before = db.scalar(select(ClinicalNote.id).order_by(ClinicalNote.id.desc()))
    r = run_tool(db, nurse, "assist.news2", encounter_id=enc.id)
    assert isinstance(r["score"], int) and r["patient"]
    assert db.scalar(select(ClinicalNote.id).order_by(ClinicalNote.id.desc())) == before
    # T1: files a draft note for the nurse to sign
    r = run_tool(db, nurse, "assist.braden", encounter_id=enc.id, sensory="2", moisture="2", activity="1", mobility="2", nutrition="2", friction="1")
    n = db.get(ClinicalNote, r["note_id"])
    assert n.status == "draft" and "BRADEN" in n.body and r["score"] == 10
    # T2: a suggestion waits for the named person and is filed once signed
    icu = _agent(db, "icu_agent")
    r = run_tool(db, icu, "assist.wean_readiness", encounter_id=enc.id, rr=20, tidal_volume=400, pf_ratio=250, peep=5, fio2=35, rass=0)
    a = db.get(Approval, r["approval_id"])
    assert a.status == "pending" and a.required_role == "intensivist" and a.payload["dept"] == "icu"
    with pytest.raises(ValueError):
        run_tool(db, icu, "assist.wean_readiness", rr=20, tidal_volume=400, pf_ratio=250, peep=5, fio2=35, rass=0)  # no patient


@db_only
def test_pathways_and_watch_lists(db):
    enc = db.scalar(select(Encounter).where(Encounter.department == "ed", Encounter.status != "discharged"))
    enc.chief_complaint, enc.vitals = "Fever and productive cough", {"rr": 26, "sbp": 95, "hr": 120, "temp": 38.9, "spo2": 92, "gcs": 15}
    db.commit()
    ed = _agent(db, "ed_scribe")
    found = run_tool(db, ed, "ed.pathway_check", encounter_id=enc.id)["triggered"]
    assert found[0]["pathway"] == "sepsis"
    r = run_tool(db, ed, "ed.start_pathway", encounter_id=enc.id, pathway="sepsis")
    tasks = db.scalars(select(Task).where(Task.encounter_id == enc.id, Task.payload["pathway"].astext == "sepsis")).all()
    assert len(tasks) == r["steps"] == 6 and {t.assigned_role for t in tasks} == {"ed_nurse", "ed_physician"}
    q = run_tool(db, ed, "ed.acuity_queue")
    mine = next(r for r in q if r["encounter_id"] == enc.id)
    assert mine["warning_score"] >= 7 and "emergency" in mine["flags"][0]
    assert [r["warning_score"] or 0 for r in q] == sorted([r["warning_score"] or 0 for r in q], reverse=True)
    for name, holder in (("beds.discharge_prediction", "bed_agent"), ("beds.capacity_forecast", "bed_agent"),
                         ("infection.outbreak_check", "infection_agent"), ("nursing.handover_status", "nursing_office_agent")):
        assert run_tool(db, _agent(db, holder), name) is not None, name
