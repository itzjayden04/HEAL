"""Stay and services, the receiving team's choices on a request, bed board actions and the knock-on updates. Needs Postgres."""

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


def _book_theatre(client, surgeon):
    """A surgeon books theatre for patient 1's visit (the step form of the surgery agent)."""
    r = client.post("/api/agents/surgery_agent/tools/surgery.book_theatre", headers=surgeon,
                    json={"args": {"encounter_id": 1, "priority": "urgent",
                                   "answers": {"procedure": "Laparoscopic appendicectomy", "side": "Not applicable",
                                               "urgency_ncepod": "Urgent (hours)", "expected_duration": "60",
                                               "anaesthesia": "General"}}})
    assert r.status_code == 200, r.text
    return r.json()["result"]["task_id"]


def test_theatre_booking_lets_the_theatre_nurse_choose_everything(client):
    surgeon, ot = _as(client, "surgeon"), _as(client, "ot_nurse")
    tid = _book_theatre(client, surgeon)
    form = client.get(f"/api/tasks/{tid}/fulfil", headers=ot).json()
    names = {f["name"] for f in form["fields"]}
    assert {"theatre", "date", "start_time", "after_surgery"} <= names
    assert form["bed"] and form["bed_for_later"]
    assert {"room_class", "diet", "special_care"} <= {f["name"] for f in form["stay_fields"]}
    assert "VIP suite" in next(f for f in form["stay_fields"] if f["name"] == "room_class")["options"]
    beds = client.get("/api/beds", headers=ot).json()
    free = next(b for b in beds if b["status"] == "free")
    r = client.post(f"/api/tasks/{tid}/fulfil", headers=ot, json={
        "answers": {"theatre": "Theatre 2", "date": "2026-12-14", "start_time": "09:30", "after_surgery": "ICU",
                    "send_a_porter_to_collect_the_patient": "Yes", "collect_at": "09:00"},
        "stay": {"room_class": "VIP suite", "diet": "Nil by mouth", "special_care": ["Fall risk"]},
        "reserve_bed_id": free["id"]})
    assert r.status_code == 200, r.text
    did = r.json()["did"]
    assert any("Porter booked" in d for d in did) and any("Held" in d for d in did)
    task = r.json()["task"]
    assert task["status"] == "in_progress" and task["payload"]["fulfil"]["theatre"] == "Theatre 2"
    held = next(b for b in client.get("/api/beds", headers=ot).json() if b["id"] == free["id"])
    assert held["status"] == "reserved"
    tasks = client.get("/api/tasks", headers=ot).json()
    assert any(t["assigned_role"] == "porter" and "Theatre 2" in t["title"] for t in tasks)
    assert any(t["assigned_role"] == "food_services" and "Nil by mouth" in t["title"] for t in tasks)
    enc = next(e for e in client.get("/api/encounters", headers=ot).json() if e["id"] == 1)
    assert enc["stay"]["room_class"] == "VIP suite" and enc["stay"]["reserved_bed_id"] == free["id"]
    # The surgeon hears about it in Notifications.
    inbox = client.get("/api/messages", headers=surgeon).json()
    assert any("Booked" in m["subject"] for m in inbox)
    # A bystander can't fill it in.
    assert client.post(f"/api/tasks/{tid}/fulfil", headers=_as(client, "pharmacist"), json={"answers": {}}).status_code == 403


def test_bed_moves_book_the_clean_and_blocked_beds_say_why(client):
    ward = _as(client, "ward_nurse")
    beds = client.get("/api/beds", headers=ward).json()
    enc = next(e for e in client.get("/api/encounters", headers=ward).json() if e["bed_id"])
    old = enc["bed_id"]
    free = next(b for b in beds if b["status"] == "free")
    r = client.patch(f"/api/encounters/{enc['id']}/stay", headers=ward, json={"bed_id": free["id"]})
    assert r.status_code == 200 and r.json()["bed_id"] == free["id"]
    beds = {b["id"]: b for b in client.get("/api/beds", headers=ward).json()}
    assert beds[old]["status"] == "cleaning" and beds[free["id"]]["status"] == "occupied"
    tasks = client.get("/api/tasks", headers=ward).json()
    assert any(t["assigned_role"] == "housekeeping" and beds[old]["label"] in t["title"] for t in tasks)
    # Housekeeping marks it clean; the cleaning job closes by itself.
    hk = _as(client, "housekeeping")
    assert client.patch(f"/api/beds/{old}", headers=hk, json={"status": "blocked"}).status_code == 403
    assert client.patch(f"/api/beds/{old}", headers=hk, json={"status": "free"}).status_code == 200
    assert all(t["status"] == "done" for t in client.get("/api/tasks", headers=ward).json()
               if t["assigned_role"] == "housekeeping" and beds[old]["label"] in t["title"])
    # Out of service beds can't take a patient, and say so.
    client.patch(f"/api/beds/{old}", headers=ward, json={"status": "blocked"})
    r = client.patch(f"/api/encounters/{enc['id']}/stay", headers=ward, json={"bed_id": old})
    assert r.status_code == 409 and "blocked" in r.json()["detail"]


def test_front_desk_picks_the_visit_and_keeps_details(client):
    rec = _as(client, "reception")
    r = client.post("/api/patients", headers=rec, json={
        "full_name": "Lim Wei Ling", "date_of_birth": "1990-04-02", "sex": "F", "chief_complaint": "Knee review",
        "visit_type": "Outpatient", "department": "opd", "allergies": ["Penicillin"],
        "profile": {"payer": "Private insurance", "next_of_kin": "Lim Ah Kow"}})
    assert r.status_code == 201, r.text
    assert (r.json()["encounter_type"], r.json()["department"]) == ("Outpatient", "opd")
    pid = r.json()["patient_id"]
    assert client.post("/api/patients", headers=rec, json={"full_name": "X", "date_of_birth": "1990-01-01", "sex": "F",
                                                           "chief_complaint": "x", "visit_type": "Spa"}).status_code == 422
    p = client.patch(f"/api/patients/{pid}/profile", headers=rec, json={"answers": {"preferred_language": "Mandarin", "bogus": 1}}).json()
    assert p["profile"]["preferred_language"] == "Mandarin" and "bogus" not in p["profile"]
    assert client.patch(f"/api/patients/{pid}/profile", headers=_as(client, "porter"), json={"answers": {}}).status_code == 403


def test_navigation_follows_the_agreed_order(client):
    ward = _as(client, "ward_nurse")
    nav = [n["id"] for n in client.get("/api/manifests/ward_nurse", headers=ward).json()["manifest"]["nav"]]
    assert nav[-8:] == ["approvals", "tasks", "beds", "patients", "agent", "requests", "knowledge", "activity"]
    admin = _as(client, "admin")
    anav = [n["id"] for n in client.get("/api/manifests/admin", headers=admin).json()["manifest"]["nav"]]
    assert anav == ["front-desk", "appointments", "approvals", "tasks", "beds", "patients", "staff", "agent", "requests", "knowledge",
                    "governance", "activity", "audit"]
    for role, has in (("clinic_doctor", True), ("reception", True), ("ward_nurse", False), ("porter", False)):
        ids = [n["id"] for n in client.get(f"/api/manifests/{role}", headers=_as(client, role)).json()["manifest"]["nav"]]
        assert ("appointments" in ids) is has, role
    hk = _as(client, "housekeeping")
    assert "patients" not in [n["id"] for n in client.get("/api/manifests/housekeeping", headers=hk).json()["manifest"]["nav"]]


def test_finishing_a_task_tells_whoever_asked(client):
    ward, porter = _as(client, "ward_nurse"), _as(client, "porter")
    t = client.post("/api/tasks", headers=ward, json={"title": "Take bed 4 to X-ray", "assigned_role": "porter", "encounter_id": 1}).json()
    client.patch(f"/api/tasks/{t['id']}", headers=porter, json={"status": "done"})
    inbox = client.get("/api/messages", headers=ward).json()
    assert any("is done" in m["subject"] for m in inbox)


def test_the_nurse_can_overrule_the_suggested_triage_level(client):
    nurse = _as(client, "ed_nurse")
    pending = [a for a in client.get("/api/approvals?status=pending", headers=nurse).json() if a["action"] == "triage_level"]
    assert pending, "the seed leaves one triage suggestion waiting"
    a = pending[0]
    other = 1 if a["payload"]["level"] != 1 else 2
    r = client.post(f"/api/approvals/{a['id']}/approve", headers=nurse, json={"changes": {"level": other}, "note": "Looks worse in person"})
    assert r.status_code == 200, r.text
    assert r.json()["payload"]["level"] == other and r.json()["payload"]["suggested_level"] == a["payload"]["level"]
    enc = next(e for e in client.get("/api/encounters", headers=nurse).json() if e["id"] == a["encounter_id"])
    assert enc["triage_level"] == other


def test_triage_can_be_set_by_hand_and_closes_the_suggestion(client):
    nurse = _as(client, "ed_nurse")
    a = next(a for a in client.get("/api/approvals?status=pending", headers=nurse).json() if a["action"] == "triage_level")
    r = client.post(f"/api/encounters/{a['encounter_id']}/triage", headers=nurse, json={"level": 2, "reason": "Chest pain"})
    assert r.status_code == 200 and r.json()["triage_level"] == 2
    closed = next(x for x in client.get("/api/approvals?status=rejected", headers=nurse).json() if x["id"] == a["id"])
    assert closed["status"] == "rejected" and "set by hand" in closed["decision_note"]
    assert client.post(f"/api/encounters/{a['encounter_id']}/triage", headers=_as(client, "porter"),
                       json={"level": 3}).status_code == 403


def test_the_nurse_picks_a_different_bed_than_suggested(client):
    ward = _as(client, "ward_nurse")
    ed_enc = next(e for e in client.get("/api/encounters", headers=ward).json()
                  if e["encounter_type"] == "ED" and e["status"] != "discharged")
    r = client.post("/api/agents/ward_agent/tools/ward.suggest_bed", headers=ward, json={"args": {"encounter_id": ed_enc["id"]}})
    assert r.status_code == 200, r.text
    aid = r.json()["result"]["approval_id"]
    suggested = r.json()["result"]["bed"]
    pick = next(b for b in client.get("/api/beds", headers=ward).json()
                if b["status"] == "free" and b["label"] != suggested and b["ward"] not in ("ED Cubicles", "ED Resus"))
    r = client.post(f"/api/approvals/{aid}/approve", headers=ward, json={"changes": {"bed_id": pick["id"]}})
    assert r.status_code == 200, r.text
    assert r.json()["payload"]["bed"] == pick["label"] and r.json()["payload"]["suggested_bed"] == suggested
    enc = next(e for e in client.get("/api/encounters", headers=ward).json() if e["id"] == ed_enc["id"])
    assert enc["bed_id"] == pick["id"] and enc["status"] == "admitted"
    if ed_enc["bed_id"]:  # the ED cubicle it left is booked for cleaning
        tasks = client.get("/api/tasks", headers=ward).json()
        assert any(t["assigned_role"] == "housekeeping" and "Discharge clean" in t["title"] for t in tasks)


def test_holding_a_bed_and_releasing_it(client):
    ward = _as(client, "ward_nurse")
    enc = next(e for e in client.get("/api/encounters", headers=ward).json() if e["encounter_type"] == "ED")
    free = next(b for b in client.get("/api/beds", headers=ward).json() if b["status"] == "free" and b["ward"] != "ED Cubicles")
    r = client.patch(f"/api/encounters/{enc['id']}/stay", headers=ward, json={"reserve_bed_id": free["id"]})
    assert r.status_code == 200, r.text
    beds = {b["id"]: b for b in client.get("/api/beds", headers=ward).json()}
    assert beds[free["id"]]["status"] == "reserved"
    assert client.patch(f"/api/beds/{free['id']}", headers=ward, json={"status": "free"}).status_code == 200
    stay_now = next(e for e in client.get("/api/encounters", headers=ward).json() if e["id"] == enc["id"])["stay"] or {}
    assert "reserved_bed_id" not in stay_now


def test_discharge_plan_books_the_work_around_it(client):
    ward = _as(client, "ward_nurse")
    fields = {f["name"] for f in client.get("/api/discharge/form", headers=ward).json()["fields"]}
    assert {"going_to", "transport", "follow_up"} <= fields
    enc = next(e for e in client.get("/api/encounters", headers=ward).json() if e["encounter_type"] == "inpatient")
    r = client.post(f"/api/encounters/{enc['id']}/discharge-plan", headers=ward, json={"answers": {
        "going_to": "Home", "transport": "Hospital transport", "follow_up": "Clinic in 2 weeks",
        "equipment_at_home": ["Walking frame"]}})
    assert r.status_code == 200, r.text
    assert r.json()["encounter"]["status"] == "discharging"
    roles = {t["assigned_role"] for t in client.get("/api/tasks", headers=ward).json() if t["encounter_id"] == enc["id"]}
    assert {"porter", "reception", "occupational_therapist"} <= roles


def _approve(client, action, role="ed_physician"):
    h = _as(client, role)
    a = next(a for a in client.get("/api/approvals?status=pending", headers=h).json()
             if a["action"] == action and not a["payload"].get("contraindicated"))
    r = client.post(f"/api/approvals/{a['id']}/approve", headers=h, json={})
    assert r.status_code == 200, r.text
    return r.json()


def test_a_critical_report_must_say_who_was_told_and_reaches_the_orderer(client):
    order = _approve(client, "imaging_order")
    rad = _as(client, "radiologist")
    body = {"findings": "Acute subdural haematoma.", "impression": "Acute subdural.", "template": "CT head",
            "contrast": "None", "result": "Critical, phoned through"}
    assert client.post(f"/api/approvals/{order['id']}/report", headers=rad, json=body).status_code == 422
    r = client.post(f"/api/approvals/{order['id']}/report", headers=rad, json={**body, "told": "ED registrar, 14:20"})
    assert r.status_code == 200 and r.json()["payload"]["report"]["result"] == "Critical, phoned through"
    doc = _as(client, "ed_physician")
    assert any(m["subject"].startswith("Report ready") for m in client.get("/api/messages", headers=doc).json())
    assert any(t["title"].startswith("Act on critical result") and t["assigned_role"] == "ed_physician"
               for t in client.get("/api/tasks", headers=doc).json())


def test_pharmacist_queries_then_verifies_and_the_nurse_records_a_missed_dose(client):
    """Pharmacy first: the dose waits from the moment the doctor signs. The patient is in the ED, so the ED nurse gives it."""
    order = _approve(client, "medication_order")
    ward, pharm = _as(client, "ed_nurse"), _as(client, "pharmacist")
    give = next(t for t in client.get("/api/tasks", headers=ward).json() if (t["payload"] or {}).get("approval_id") == order["id"])
    assert (give["status"], give["assigned_role"], give["payload"]["because"]) == ("blocked", "ed_nurse", "pharmacy check")
    early = client.post(f"/api/tasks/{give['id']}/fulfil", headers=ward, json={"answers": {"outcome": "Given", "time_given": "09:00"}, "done": True})
    assert early.status_code == 409 and early.json()["detail"] == "Pharmacy has not checked this order yet."
    r = client.post(f"/api/approvals/{order['id']}/query", headers=pharm, json={"reasons": ["Dose"], "note": "Check weight"})
    assert r.status_code == 200, r.text
    tasks = {t["id"]: t for t in client.get("/api/tasks", headers=ward).json()}
    assert tasks[give["id"]]["status"] == "blocked"
    asked = next(t for t in tasks.values() if t["title"].startswith("Answer pharmacy query"))
    assert asked["payload"]["query_approval_id"] == order["id"]
    doc = _as(client, "ed_physician")
    r = client.post(f"/api/approvals/{order['id']}/answer-query", headers=doc, json={"action": "keep", "note": "Weighed today"})
    assert r.status_code == 200 and r.json()["payload"]["query_reply"]["note"] == "Weighed today", r.text
    assert next(t for t in client.get("/api/tasks", headers=doc).json() if t["id"] == asked["id"])["status"] == "done"
    live = next(a for a in client.get("/api/approvals?status=", headers=pharm).json() if a["id"] == order["id"])
    assert live["safety"]["blocked"] is False and live["safety"]["stale"] is False and len(live["safety"]["checks"]) == 3
    r = client.post(f"/api/approvals/{order['id']}/verify", headers=pharm,
                    json={"supply_from": "Ward stock", "days": 3, "interventions": ["Timing changed"]})
    assert r.status_code == 200 and r.json()["payload"]["supply_from"] == "Ward stock"
    assert r.json()["payload"]["query"]["note"] == "Check weight" and "query_reply" in r.json()["payload"]  # the history stays
    g = next(t for t in client.get("/api/tasks", headers=ward).json() if t["id"] == give["id"])
    assert g["status"] == "pending" and g["payload"]["verified"] is True
    form = client.get(f"/api/tasks/{give['id']}/fulfil", headers=ward).json()
    assert form["kind"] == "medication.give" and form["bed"] is False
    r = client.post(f"/api/tasks/{give['id']}/fulfil", headers=ward, json={
        "answers": {"outcome": "Not given", "reason_not_given": "Nil by mouth"}, "done": True})
    assert r.status_code == 200 and "Missed dose recorded" in r.json()["did"]
    assert any(m["subject"].startswith("Dose not given") for m in client.get("/api/messages", headers=doc).json())
    tl = client.get(f"/api/patients/{order['patient_id']}/timeline", headers=doc).json()
    assert any(i["title"] == "Dose not given" for i in tl["items"])


def test_handover_is_edited_signed_and_sent_to_the_next_nurse(client):
    ward = _as(client, "ward_nurse")
    enc = next(e for e in client.get("/api/encounters", headers=ward).json() if e["department"] == "ward")
    assert client.post(f"/api/encounters/{enc['id']}/handover", headers=ward, json={}).status_code == 422
    r = client.post(f"/api/encounters/{enc['id']}/handover", headers=ward, json={
        "sbar": {"Situation": "Day 2 after a fall.", "Recommendation": "Repeat bloods at 18:00."},
        "answers": {"resuscitation_status": "Full resuscitation", "mobility": "Needs one helper", "watch_for": ["Falls"]},
        "handed_to": "icu_nurse"})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "signed" and "Watch for: Falls" in r.json()["body"]
    inbox = client.get("/api/messages", headers=_as(client, "icu_nurse")).json()
    assert any(m["subject"].startswith("Handover from") for m in inbox)


# ---------------------------------------------------------------- a ward bed makes the visit an inpatient one
def _ed_visit(client, h):
    return next(e for e in client.get("/api/encounters", headers=h).json() if e["department"] == "ed" and e["bed_id"])


def _free(client, h, ward):
    return next(b for b in client.get("/api/beds", headers=h).json() if b["status"] == "free" and b["ward"] == ward)


def _visit(client, h, eid):
    return next(e for e in client.get("/api/encounters", headers=h).json() if e["id"] == eid)


def test_arranging_a_ward_bed_admits_the_ed_patient(client):
    """Task list > Arrange it, as the bed manager: the patient must reach the ward and its Discharges page."""
    bm = _as(client, "bed_manager")
    enc = _ed_visit(client, bm)
    t = client.post("/api/tasks", headers=bm, json={"title": "Find a ward bed", "encounter_id": enc["id"], "assigned_role": "bed_manager"})
    assert t.status_code == 201, t.text
    r = client.post(f"/api/tasks/{t.json()['id']}/fulfil", headers=bm, json={"answers": {}, "bed_id": _free(client, bm, "Ward 3A")["id"]})
    assert r.status_code == 200, r.text
    now = _visit(client, bm, enc["id"])
    assert (now["department"], now["encounter_type"], now["status"]) == ("ward", "inpatient", "admitted")


def test_moving_between_ed_beds_stays_an_ed_visit(client):
    bm = _as(client, "bed_manager")
    enc = _ed_visit(client, bm)
    r = client.patch(f"/api/encounters/{enc['id']}/stay", headers=bm, json={"bed_id": _free(client, bm, "ED Cubicles")["id"]})
    assert r.status_code == 200, r.text
    assert (r.json()["department"], r.json()["status"]) == ("ed", enc["status"])


def test_visits_already_stuck_in_a_ward_bed_are_repaired_once(client):
    from app import stay
    from app.models import Bed, Encounter

    bm = _as(client, "bed_manager")
    enc, bed = _ed_visit(client, bm), _free(client, bm, "Ward 3B")
    with SessionLocal() as s:
        s.get(Encounter, enc["id"]).bed_id = bed["id"]
        b = s.get(Bed, bed["id"])
        b.status, b.patient_id = "occupied", enc["patient_id"]
        s.commit()
        assert stay.admit_placed(s) == 1 and stay.admit_placed(s) == 0
    assert _visit(client, bm, enc["id"])["department"] == "ward"
