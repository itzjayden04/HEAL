"""A dose reaches the patient only after pharmacy and a fresh safety check. Queries have an answer. No database needed."""

import os
from datetime import datetime, timezone

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi import HTTPException  # noqa: E402

from app import stay  # noqa: E402
from app.models import Approval, AuditLog, Bed, Encounter, Message, Task  # noqa: E402
from app.routers import clinical  # noqa: E402
from app.schemas import DecisionIn, TaskPatch, VerifyIn  # noqa: E402
from tests.test_signoff import NEGATIVE, POSITIVE, FakeDb, drug, order, patient, sign_in  # noqa: E402,F401

NOT_CHECKED = "Pharmacy has not checked this order yet."


def give(status="blocked", **kw):
    pl = {"approval_id": 6, **({"because": "pharmacy check"} if status == "blocked" else {}), **kw.pop("payload", {})}
    return Task(**{**dict(id=11, title="Give Carbamazepine 100 mg PO", department="ward", assigned_role="ward_nurse", encounter_id=3,
                          status=status, tier="T1", depends_on=[], payload=pl), **kw})


def signed(verified=False, **payload):
    a = order(status="approved")
    a.created_at = a.decided_at = datetime(2026, 12, 20, tzinfo=timezone.utc)
    a.payload = {**a.payload, **({"verified_by": "Pharm P", "verified_at": "2026-12-20"} if verified else {}), **payload}
    return a


def ward(a, t, *rows, pgx=NEGATIVE, **kw):
    # Task.created_at is set by the database; the route returns it.
    return FakeDb(a, drug(), patient(pgx=pgx, mrn="HEAL-1", **kw), Encounter(id=3, patient_id=21, department="ward", bed_id=None), *rows, tasks=[t])


def record(db, outcome="Given", done=True, **kw):
    return clinical.fulfil(11, clinical.FulfilIn(answers={"outcome": outcome, "time_given": "09:00", "reason_not_given": "Nil by mouth"},
                                                 done=done, **kw), db)


def refused(status, fn, *args, **kw):
    with pytest.raises(HTTPException) as e:
        fn(*args, **kw)
    assert e.value.status_code == status, e.value.detail
    return e.value.detail


def actions(db):
    return [x.action for x in db.of(AuditLog)]


# ---------------------------------------------------------------- approving
def approve(db, sign_in):
    sign_in("ed_physician")
    clinical._decide(6, DecisionIn(), "approved", db)
    return db.of(Task)[0]


def test_approval_makes_a_give_task_that_waits_for_pharmacy(sign_in):
    t = approve(FakeDb(order(), drug(), patient(pgx=NEGATIVE), Encounter(id=3, patient_id=21, department="ward", bed_id=None)), sign_in)
    assert t.title.startswith("Give ") and t.status == "blocked" and t.payload["because"] == "pharmacy check"
    assert (t.assigned_role, t.department) == ("ward_nurse", "ward")


@pytest.mark.parametrize("dept,ward_name,role", [("ed", None, "ed_nurse"), ("ed", "ED Cubicles", "ed_nurse"), ("ed", "Ward 3A", "ward_nurse")])
def test_the_give_task_goes_to_the_nurse_who_has_the_patient(sign_in, dept, ward_name, role):
    rows = [Encounter(id=3, patient_id=21, department=dept, bed_id=9 if ward_name else None)]
    if ward_name:
        rows.append(Bed(id=9, ward=ward_name, label="B1", status="occupied"))
    t = approve(FakeDb(order(), drug(), patient(pgx=NEGATIVE), *rows), sign_in)
    assert t.assigned_role == role and t.department == ("ed" if role == "ed_nurse" else "ward")


def test_doses_still_to_give_follow_the_patient_to_the_ward():
    t, old = give(department="ed", assigned_role="ed_nurse"), give(id=12, status="done", department="ed", assigned_role="ed_nurse")
    enc = Encounter(id=3, patient_id=21, department="ed", encounter_type="ED", status="in_treatment", bed_id=None, stay={})
    db = FakeDb(enc, Bed(id=9, ward="Ward 3A", label="3A-01", status="free"), tasks=[t, old])
    stay.move_bed(db, enc, 9, who="Bed", username="bed_manager", role="bed_manager")
    assert (t.assigned_role, t.department) == ("ward_nurse", "ward") and old.assigned_role == "ed_nurse"


# ---------------------------------------------------------------- recording a dose
@pytest.mark.parametrize("status", ["blocked", "pending"])  # pending: tasks made before pharmacy came first
def test_no_dose_before_pharmacy_has_checked(sign_in, status):
    sign_in("ward_nurse")
    t = give(status)
    db = ward(signed(), t)
    assert refused(409, record, db) == NOT_CHECKED
    for move in ("in_progress", "done"):
        assert refused(409, clinical.update_task, 11, TaskPatch(status=move), db) == NOT_CHECKED
    assert refused(409, clinical.fulfil, 11, clinical.FulfilIn(done=True), db) == NOT_CHECKED
    assert t.status == status and actions(db) == []


@pytest.mark.parametrize("status", ["blocked", "pending"])
def test_not_given_is_always_recorded(sign_in, status):
    sign_in("ward_nurse")
    t = give(status)
    db = ward(signed(), t, pgx=POSITIVE)
    assert "Missed dose recorded" in record(db, "Not given")["did"]
    assert t.status == "done" and "medication.not_given" in actions(db) and "medication.given" not in actions(db)


def test_not_given_without_finishing_does_not_start_an_unchecked_dose(sign_in):
    sign_in("ward_nurse")
    t = give("pending")
    record(ward(signed(), t), "Not given", done=False)
    assert t.status == "pending" and t.payload["fulfil"]["outcome"] == "Not given"


def test_a_checked_and_safe_dose_is_recorded(sign_in):
    sign_in("ward_nurse")
    a, t = signed(verified=True), give("pending", payload={"verified": True})
    db = ward(a, t)
    assert record(db)["did"] == ["Dose recorded"]
    assert t.status == "done" and "medication.given" in actions(db) and Approval in db.locked


@pytest.mark.parametrize("how", ["form", "tick"])
def test_a_result_after_pharmacy_holds_the_dose_at_the_bedside(sign_in, how):
    sign_in("ward_nurse")
    a, t = signed(verified=True), give("pending", payload={"verified": True})
    db = ward(a, t, pgx=POSITIVE)
    said = refused(409, record, db) if how == "form" else refused(409, clinical.update_task, 11, TaskPatch(status="done"), db)
    assert "not safe for this patient" in said and "HLA-B*15:02" in said and "on hold" in said
    assert t.status == "blocked" and t.payload["because"] == "safety check" and not t.payload.get("verified")
    assert "verified_by" not in a.payload  # back in pharmacy's queue, so the order can be queried and cancelled
    assert actions(db) == ["order.blocked"] and db.commits == 1
    assert db.of(Message)[0].target == "pharmacy" and db.of(Message)[0].priority == "urgent"


def test_a_dose_that_changed_is_held_and_not_called_unsafe(sign_in):
    sign_in("ward_nurse")
    renal = dict(renal_egfr_threshold=60, renal_factor=0.5)
    t = give("pending", payload={"verified": True})
    db = FakeDb(signed(verified=True), drug(**renal), patient(pgx=NEGATIVE, egfr=20), Encounter(id=3, patient_id=21, department="ward"), tasks=[t])
    said = refused(409, record, db)
    assert "dose of Carbamazepine has changed" in said and "not safe" not in said and t.status == "blocked"


def test_correcting_a_dose_already_given_is_not_a_new_dose(sign_in):
    sign_in("ward_nurse")
    t = give("done", payload={"fulfil": {"outcome": "Given", "time_given": "08:00"}})
    record(ward(signed(), t, pgx=POSITIVE))
    assert t.payload["fulfil"]["time_given"] == "09:00" and t.status == "done"


@pytest.mark.parametrize("how", ["form", "tick"])
def test_two_nurses_recording_one_dose_at_once_record_it_once(sign_in, how):
    """The second one waits for the order's lock, then finds the dose already recorded."""
    sign_in("ward_nurse")
    t = give("pending", payload={"verified": True})
    db = ward(signed(verified=True), t)

    def the_first_nurse_finished(row):
        assert Approval in db.locked  # read again only once the lock is held
        row.status, row.payload = "done", {**row.payload, "fulfil": {"outcome": "Given", "time_given": "08:59"}}

    db.refresh = the_first_nurse_finished
    said = refused(409, record, db) if how == "form" else refused(409, clinical.update_task, 11, TaskPatch(status="done"), db)
    assert "already recorded" in said and t.payload["fulfil"]["time_given"] == "08:59" and actions(db) == []


def test_a_cancelled_order_is_never_given(sign_in):
    sign_in("ward_nurse")
    a = signed(verified=True)
    a.status = "cancelled"
    t = give("done", payload={"not_needed": True})
    db = ward(a, t)
    assert "cancelled" in refused(409, record, db)
    assert "cancelled" in refused(409, clinical.update_task, 11, TaskPatch(status="pending"), db)
    assert t.status == "done" and actions(db) == []


# ---------------------------------------------------------------- urgent, before pharmacy
def test_an_urgent_dose_is_given_with_a_reason_and_pharmacy_is_told(sign_in):
    sign_in("ward_nurse", "Nurse N")
    a, t = signed(), give()
    db = ward(a, t)
    record(db, urgent_reason="Status epilepticus")
    assert t.status == "done" and a.payload["given_unverified"]["reason"] == "Status epilepticus"
    log = next(x for x in db.of(AuditLog) if x.action == "medication.given_unverified")
    assert log.details["urgent_reason"] == "Status epilepticus" and "medication.given" not in actions(db)
    m = db.of(Message)[0]
    assert (m.channel, m.target, m.priority) == ("department", "pharmacy", "urgent") and "Status epilepticus" in m.body


def test_urgent_needs_a_real_reason_a_team_nurse_and_a_clear_check(sign_in):
    sign_in("ward_nurse")
    t = give()
    refused(422, record, ward(signed(), t), urgent_reason="  now ")
    assert "not safe" in refused(409, record, ward(signed(), t, pgx=POSITIVE), urgent_reason="Status epilepticus")
    sign_in("admin")
    refused(403, record, ward(signed(), give()), urgent_reason="Status epilepticus")


def test_urgent_does_not_jump_an_open_pharmacy_question(sign_in):
    sign_in("ward_nurse")
    a = signed(query={"reasons": ["Dose"], "note": None, "by": "Pharm P", "at": "2026-12-20"})
    db = ward(a, give(payload={"because": "pharmacy query"}))
    assert "question" in refused(409, record, db, urgent_reason="Status epilepticus")
    assert actions(db) == []


# ---------------------------------------------------------------- pharmacy
def test_verifying_frees_the_dose_and_keeps_the_query_history(sign_in):
    sign_in("pharmacist", "Pharm P")
    a = signed(query={"reasons": ["Dose"], "by": "Pharm P", "at": "x"}, query_reply={"by": "Dr A", "at": "y", "note": "Correct as written"})
    t = give(department="ed", assigned_role="ed_nurse")
    db = ward(a, t)
    clinical.verify_order(6, VerifyIn(), db)
    assert t.status == "pending" and t.payload["verified"] and "because" not in t.payload and Approval in db.locked
    assert a.payload["query"]["reasons"] == ["Dose"] and a.payload["query_reply"]["note"] == "Correct as written"
    assert db.of(Message)[0].target == "ed"  # the team that gives it
    assert "Already verified" in refused(409, clinical.verify_order, 6, VerifyIn(), db)


def query(db, sign_in):
    sign_in("pharmacist", "Pharm P")
    clinical.query_order(6, clinical.QueryIn(reasons=["Dose"], note="Check weight"), db)
    return next(t for t in db.of(Task) if t.title.startswith("Answer pharmacy query"))


def test_a_query_takes_the_order_back_from_verified(sign_in):
    a, t = signed(verified=True, query_reply={"by": "Dr A", "at": "y", "note": "old"}), give("pending", payload={"verified": True})
    db = ward(a, t)
    q = query(db, sign_in)
    assert q.payload["query_approval_id"] == 6 and q.assigned_role == "ed_physician" and Approval in db.locked
    assert t.status == "blocked" and "verified_by" not in a.payload and not t.payload.get("verified")
    assert "query_reply" not in a.payload  # the new question is open


def answer(db, action, note="Correct for this weight"):
    return clinical.answer_query(6, clinical.AnswerIn(action=action, note=note), db)


def test_keeping_the_order_answers_pharmacy(sign_in):
    a, t = signed(), give()
    db = ward(a, t)
    q = query(db, sign_in)
    db.added = [x for x in db.added if not isinstance(x, Message)]
    db.locked = []
    sign_in("ed_physician", "Dr A")
    answer(db, "keep")
    r = a.payload["query_reply"]
    assert (r["by"], r["note"]) == ("Dr A", "Correct for this weight") and r["at"] and a.payload["query"]["note"] == "Check weight"
    assert a.status == "approved" and "verified_by" not in a.payload
    assert t.status == "blocked" and t.payload["because"] == "pharmacy check" and q.status == "done"
    assert db.of(Message)[0].target == "pharmacy" and "order.query_answered" in actions(db) and Approval in db.locked
    assert "no open question" in refused(409, answer, db, "keep")


def test_cancelling_the_order_closes_the_dose_as_not_needed(sign_in):
    a, t = signed(), give()
    db = ward(a, t)
    q = query(db, sign_in)
    sign_in("ed_physician", "Dr A")
    answer(db, "cancel", "Changing to gabapentin")
    assert a.status == "cancelled" and a.payload["cancelled"]["note"] == "Changing to gabapentin" and a.payload["cancelled"]["by"] == "Dr A"
    assert t.status == "done" and t.payload["not_needed"] and t.title.startswith("Not needed: ") and q.status == "done"
    assert not clinical._was_given(t) and "order.cancelled" in actions(db) and not any(x.startswith("medication.") for x in actions(db))
    assert [m.target for m in db.of(Message)].count("pharmacy") == 1


def test_who_can_answer_and_when(sign_in):
    a = signed()
    db = ward(a, give())
    sign_in("ed_physician")
    refused(409, answer, db, "keep")  # nobody asked
    query(db, sign_in)
    refused(403, answer, db, "keep")  # the pharmacist cannot answer their own question
    sign_in("ed_physician")
    refused(422, answer, db, "cancel", "  ")
    assert a.status == "approved" and "query_reply" not in a.payload


def test_a_dose_already_given_cannot_be_cancelled(sign_in):
    a = signed(query={"reasons": ["Dose"], "by": "P", "at": "x"})
    db = ward(a, give("done", payload={"fulfil": {"outcome": "Given"}}))
    sign_in("ed_physician")
    assert "already been given" in refused(409, answer, db, "cancel")
    assert a.status == "approved"


# ---------------------------------------------------------------- live safety on the list
def listed(sign_in, db, role="pharmacist"):
    sign_in(role)
    return {a.id: a.safety for a in clinical.list_approvals("", None, db)}


def test_orders_carry_a_live_safety_check(sign_in):
    db = ward(signed(), give(), pgx=POSITIVE)
    s = listed(sign_in, db)[6]
    assert s["blocked"] and not s["stale"] and "HLA-B*15:02" in s["reasons"][0] and s["checked_at"]
    assert [c["key"] for c in s["checks"]] == ["genes", "kidneys", "allergy"]
    assert not listed(sign_in, ward(signed(), give()))[6]["blocked"]
    assert "safety" not in db.rows[0].payload and db.commits == 0  # read, never stored


@pytest.mark.parametrize("status,task,filled", [("pending", None, True), ("rejected", None, False), ("cancelled", None, False),
                                                 ("approved", {"fulfil": {"outcome": "Given"}}, False),
                                                 ("approved", {"fulfil": {"outcome": "Not given"}}, True), ("approved", {}, False)])
def test_safety_is_only_for_orders_not_yet_given(sign_in, status, task, filled):
    a = signed()
    a.status = status
    s = listed(sign_in, ward(a, give("done", payload=task or {}) if task is not None else give()))[6]
    assert (s is not None) == filled


def test_safety_is_not_a_query_per_order(sign_in):
    def count(n):
        rows = []
        for i in range(n):
            a = signed()
            a.id = 100 + i
            rows.append(a)
        db = ward(signed(), give(), *rows)
        assert len(listed(sign_in, db)) == n + 1
        return db.queries

    assert count(1) == count(30)


def test_an_order_blocked_when_drafted_is_never_shown_as_ready(sign_in):
    a = order()
    a.created_at = datetime(2026, 12, 20, tzinfo=timezone.utc)
    a.payload = {**a.payload, "contraindicated": True, "warnings": ["Allergy"]}
    s = listed(sign_in, ward(a, give()))[6]
    assert s["stale"] and "blocked when it was drafted" in s["reasons"][0]
