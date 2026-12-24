"""A medicine is checked again when a person signs, not only when it was drafted. No database needed."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi import HTTPException  # noqa: E402
from sqlalchemy.orm.evaluator import UnevaluatableError, _EvaluatorCompiler  # noqa: E402

from app.dosing import block_reasons  # noqa: E402
from app.models import Approval, AuditLog, FormularyDrug, Patient, Task, User  # noqa: E402
from app.routers import clinical  # noqa: E402
from app.schemas import DecisionIn, ReportIn, VerifyIn  # noqa: E402

POSITIVE = [{"gene": "HLA-B*15:02", "result": "positive"}]
NEGATIVE = [{"gene": "HLA-B*15:02", "result": "negative"}, {"gene": "HLA-A*31:01", "result": "negative"}]


def drug(**kw):
    base = dict(name="Carbamazepine", drug_class="Anticonvulsant", route="PO", frequency="every 12 h", unit="mg",
                dose_per_kg=None, fixed_dose=100, max_single_dose=400, max_daily_dose=1200, renal_egfr_threshold=None,
                renal_factor=None, round_to=1, allergy_group=None)
    return FormularyDrug(**{**base, **kw})


def patient(**kw):
    return Patient(**{**dict(id=21, full_name="Sample", sex="F", weight_kg=60, egfr=100, allergies=[], pgx=[]), **kw})


def order(status="pending"):
    """Drafted before the gene check existed: it says nothing is wrong."""
    return Approval(id=6, action="medication_order", tool="pharmacy.suggest_dose", status=status, required_role="ed_physician",
                    requested_by_agent="pharmacist", patient_id=21, encounter_id=3, decided_by="Dr A",
                    payload={"drug": "Carbamazepine", "dose": 100, "unit": "mg", "route": "PO", "contraindicated": False, "warnings": []})


class Rows(list):
    def all(self):
        return list(self)


class FakeDb:
    """Just enough of a session for the routes: rows by id, simple WHERE clauses, and what was added, locked and saved."""

    def __init__(self, *rows, tasks=()):
        self.rows, self.added, self.commits, self.locked, self.queries = [*rows, *tasks], [], 0, [], 0

    def get(self, model, id_, with_for_update=False):
        self.queries += 1
        if with_for_update:
            self.locked.append(model)
        return next((r for r in [*self.rows, *self.added] if isinstance(r, model) and r.id == id_), None)

    def scalars(self, stmt):
        self.queries += 1
        entity = stmt.column_descriptions[0]["entity"]
        rows = [r for r in [*self.rows, *self.added] if entity and isinstance(r, entity)]
        for clause in stmt._where_criteria:
            try:
                keep = _EvaluatorCompiler(entity).process(clause)
                rows = [r for r in rows if keep(r)]
            except UnevaluatableError:  # JSON paths, arrays and joins: the test gives only the rows that matter
                pass
        return Rows(rows)

    def scalar(self, stmt):
        return next(iter(self.scalars(stmt)), None)

    def execute(self, _):
        self.queries += 1
        return Rows()

    def add(self, row):
        self.added.append(row)

    def flush(self):
        for i, r in enumerate(self.added):
            if getattr(r, "id", 0) is None:
                r.id = 1000 + i

    def commit(self):
        self.commits += 1

    def refresh(self, _):
        pass

    def of(self, model):
        return [r for r in self.added if isinstance(r, model)]


@pytest.fixture()
def sign_in(monkeypatch):
    def as_(role, name="Test Person"):
        monkeypatch.setattr(clinical, "actor", lambda *_: (name, role))
        monkeypatch.setattr(clinical, "me", lambda: User(username=role, display_name=name))
    return as_


def test_stale_draft_is_refused_and_can_still_be_rejected(sign_in):
    sign_in("ed_physician")
    a = order()
    db = FakeDb(a, drug(), patient(pgx=POSITIVE))
    with pytest.raises(HTTPException) as e:
        clinical._decide(6, DecisionIn(), "approved", db)
    assert e.value.status_code == 409 and "HLA-B*15:02" in e.value.detail
    assert a.status == "pending" and a.payload["contraindicated"] and a.payload["warnings"]
    assert a.payload["dose"] == 100  # never changed quietly
    assert not db.of(Task) and [x.action for x in db.of(AuditLog)] == ["approval.blocked"] and db.commits == 1
    assert clinical._decide(6, DecisionIn(), "rejected", db).status == "rejected"
    assert not db.of(Task)


def test_safe_draft_is_approved_and_creates_the_give_task(sign_in):
    sign_in("ed_physician")
    a = order()
    db = FakeDb(a, drug(), patient(pgx=NEGATIVE))
    assert clinical._decide(6, DecisionIn(), "approved", db).status == "approved"
    assert [t.title for t in db.of(Task)] == ["Give Carbamazepine 100 mg PO"] and not a.payload["contraindicated"]


def test_pharmacist_cannot_verify_an_order_that_is_now_blocked(sign_in):
    sign_in("pharmacist")
    a = order(status="approved")
    give = Task(id=11, title="Give Carbamazepine 100 mg PO", encounter_id=3, status="pending", payload={"approval_id": 6})
    db = FakeDb(a, drug(), patient(pgx=POSITIVE), tasks=[give])
    with pytest.raises(HTTPException) as e:
        clinical.verify_order(6, VerifyIn(), db)
    assert e.value.status_code == 409 and "on hold" in e.value.detail
    assert give.status == "blocked" and "verified_by" not in a.payload and a.status == "approved"
    assert [x.action for x in db.of(AuditLog)] == ["order.blocked"] and db.commits == 1


def test_an_order_heal_cannot_dose_is_refused_at_signing_and_at_verifying(sign_in):
    """No weight on record for a weight-based medicine: HEAL can derive nothing, so nobody signs, verifies or gives it."""
    weight_based = dict(fixed_dose=None, dose_per_kg=5, round_to=1)
    no_weight = dict(weight_kg=None, pgx=NEGATIVE)

    sign_in("ed_physician")
    a = order()
    db = FakeDb(a, drug(**weight_based), patient(**no_weight))
    with pytest.raises(HTTPException) as e:
        clinical._decide(6, DecisionIn(), "approved", db)
    assert e.value.status_code == 409 and "no recorded weight" in e.value.detail
    assert a.status == "pending" and not db.of(Task)
    assert not a.payload["contraindicated"]  # the medicine is not unsafe, HEAL just can't work the dose out

    sign_in("pharmacist")
    b = order(status="approved")
    give = Task(id=11, title="Give Carbamazepine 100 mg PO", encounter_id=3, status="blocked", payload={"approval_id": 6})
    db2 = FakeDb(b, drug(**weight_based), patient(**no_weight), tasks=[give])
    with pytest.raises(HTTPException) as e:
        clinical.verify_order(6, VerifyIn(), db2)
    assert e.value.status_code == 409 and "no recorded weight" in e.value.detail
    assert give.status == "blocked" and "verified_by" not in b.payload

    safety = clinical._safety(db2, b)
    assert safety["blocked"] is True
    assert {c["key"]: c["state"] for c in safety["checks"]}["kidneys"] != "clear"


def test_block_reasons_cover_allergy_kidneys_and_a_missing_weight():
    assert block_reasons(drug(allergy_group="penicillin"), patient(allergies=["Penicillin"]))
    renal = dict(fixed_dose=None, dose_per_kg=5, renal_egfr_threshold=30, renal_factor=0)
    assert block_reasons(drug(**renal), patient(egfr=20))
    assert block_reasons(drug(**renal), patient(egfr=20, weight_kg=None))
    assert not block_reasons(drug(**renal), patient(egfr=90, weight_kg=None))
    assert not block_reasons(drug(renal_egfr_threshold=30, renal_factor=0.5), patient(egfr=20))  # reduced, not blocked


# ---------------------------------------------------------------- the dose itself can go stale
RENAL = dict(name="Paracetamol IV", fixed_dose=None, dose_per_kg=15, max_single_dose=1000, max_daily_dose=4000, renal_egfr_threshold=30,
             renal_factor=0.75, round_to=50)


def paracetamol(status="pending", **payload):
    a = order(status)
    a.payload = {**a.payload, "drug": "Paracetamol IV", "dose": 1000, "route": "IV", **payload}
    return a


def test_a_dose_the_kidneys_would_now_lower_is_not_approved(sign_in):
    sign_in("ed_physician")
    a = paracetamol()
    db = FakeDb(a, drug(**RENAL), patient(weight_kg=70, egfr=20))
    with pytest.raises(HTTPException) as e:
        clinical._decide(6, DecisionIn(), "approved", db)
    assert e.value.status_code == 409 and "dose of Paracetamol IV has changed" in e.value.detail and "750" in e.value.detail
    assert "not safe" not in e.value.detail
    assert a.status == "pending" and a.payload["dose"] == 1000 and not a.payload["contraindicated"] and not db.of(Task)
    assert clinical._decide(6, DecisionIn(), "rejected", db).status == "rejected"


def test_a_stale_dose_is_not_verified(sign_in):
    sign_in("pharmacist")
    a = paracetamol("approved")
    give = Task(id=11, title="Give Paracetamol IV 1000 mg IV", encounter_id=3, status="blocked", payload={"approval_id": 6})
    with pytest.raises(HTTPException) as e:
        clinical.verify_order(6, VerifyIn(), FakeDb(a, drug(**RENAL), patient(weight_kg=70, egfr=20), tasks=[give]))
    assert e.value.status_code == 409 and "has changed" in e.value.detail and "verified_by" not in a.payload


def test_a_dose_the_doctor_typed_is_theirs_but_the_stops_still_hold(sign_in):
    sign_in("ed_physician")
    typed = dict(dose=800, heal_dose=1000, prescribed_by_doctor=True)
    assert clinical._decide(6, DecisionIn(), "approved", FakeDb(paracetamol(**typed), drug(**RENAL), patient(weight_kg=70, egfr=90))).status == "approved"
    for stop, pt in ((dict(allergy_group="paracetamol"), dict(allergies=["Paracetamol"])), (dict(renal_factor=0), dict(egfr=20))):
        with pytest.raises(HTTPException) as e:
            clinical._decide(6, DecisionIn(), "approved", FakeDb(paracetamol(**typed), drug(**{**RENAL, **stop}), patient(weight_kg=70, **pt)))
        assert e.value.status_code == 409 and "not safe" in e.value.detail
    with pytest.raises(HTTPException) as e:
        a = order()
        a.payload = {**a.payload, "dose": 200, "heal_dose": 100, "prescribed_by_doctor": True}
        clinical._decide(6, DecisionIn(), "approved", FakeDb(a, drug(), patient(pgx=POSITIVE)))
    assert "HLA-B*15:02" in e.value.detail


def test_a_doctor_who_took_heals_dose_is_told_when_it_changes(sign_in):
    sign_in("ed_physician")
    a = paracetamol(heal_dose=1000, prescribed_by_doctor=True)
    with pytest.raises(HTTPException) as e:
        clinical._decide(6, DecisionIn(), "approved", FakeDb(a, drug(**RENAL), patient(weight_kg=70, egfr=20)))
    assert "has changed" in e.value.detail


@pytest.mark.parametrize("rows", [(drug(),), (patient(),)])
def test_an_order_that_cannot_be_checked_is_not_approved(sign_in, rows):
    sign_in("ed_physician")
    a = order()
    with pytest.raises(HTTPException) as e:
        clinical._decide(6, DecisionIn(), "approved", FakeDb(a, *rows))
    assert e.value.status_code == 409 and "can't re-check this order" in e.value.detail and "not safe" not in e.value.detail
    assert a.status == "pending" and not a.payload["contraindicated"]


def test_approving_locks_the_row(sign_in):
    sign_in("ed_physician")
    db = FakeDb(order(), drug(), patient(pgx=NEGATIVE))
    clinical._decide(6, DecisionIn(), "approved", db)
    assert db.locked[0] is Approval


# ---------------------------------------------------------------- signing a report
def test_a_broken_report_draft_is_refused_not_a_crash(sign_in):
    sign_in("radiologist")
    study = Approval(id=9, action="imaging_order", status="approved", payload={"study": "CT head"})
    for payload in ({}, {"imaging_approval_id": 9, "findings": "x"}, {"imaging_approval_id": 404, "findings": "x", "impression": "y"}):
        a = Approval(id=6, action="report_draft", status="pending", required_role="radiologist", payload=payload)
        db = FakeDb(a, study)
        with pytest.raises(HTTPException) as e:
            clinical._decide(6, DecisionIn(), "approved", db)
        assert e.value.status_code == 409 and db.commits == 0 and "report" not in study.payload


def test_signing_a_report_locks_the_study(sign_in):
    sign_in("radiologist")
    study = Approval(id=9, action="imaging_order", status="approved", payload={"study": "CT head"}, required_role="ed_physician")
    db = FakeDb(study)
    clinical.sign_report(9, ReportIn(findings="Clear", impression="Normal"), db)
    assert db.locked == [Approval] and study.payload["report"]["impression"] == "Normal"
    with pytest.raises(HTTPException) as e:  # the second person to sign finds it signed, and overwrites nothing
        clinical.sign_report(9, ReportIn(findings="Bleed", impression="Bleed"), db)
    assert e.value.status_code == 409 and study.payload["report"]["impression"] == "Normal"
