"""A medicine is checked again when a person signs, not only when it was drafted. No database needed."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi import HTTPException  # noqa: E402

from app.dosing import block_reasons  # noqa: E402
from app.models import Approval, AuditLog, FormularyDrug, Patient, Task  # noqa: E402
from app.routers import clinical  # noqa: E402
from app.schemas import DecisionIn, VerifyIn  # noqa: E402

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


class FakeDb:
    def __init__(self, *rows, tasks=()):
        self.rows, self.tasks, self.added, self.commits = rows, list(tasks), [], 0

    def get(self, model, id_):
        return next((r for r in self.rows if isinstance(r, model) and r.id == id_), None)

    def scalar(self, _):
        return next((r for r in self.rows if isinstance(r, FormularyDrug)), None)

    def scalars(self, _):
        return self.tasks

    def add(self, row):
        self.added.append(row)

    def commit(self):
        self.commits += 1

    def of(self, model):
        return [r for r in self.added if isinstance(r, model)]


@pytest.fixture()
def sign_in(monkeypatch):
    return lambda role: monkeypatch.setattr(clinical, "actor", lambda *_: ("Test Person", role))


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


def test_block_reasons_cover_allergy_kidneys_and_a_missing_weight():
    assert block_reasons(drug(allergy_group="penicillin"), patient(allergies=["Penicillin"]))
    renal = dict(fixed_dose=None, dose_per_kg=5, renal_egfr_threshold=30, renal_factor=0)
    assert block_reasons(drug(**renal), patient(egfr=20))
    assert block_reasons(drug(**renal), patient(egfr=20, weight_kg=None))
    assert not block_reasons(drug(**renal), patient(egfr=90, weight_kg=None))
    assert not block_reasons(drug(renal_egfr_threshold=30, renal_factor=0.5), patient(egfr=20))  # reduced, not blocked
