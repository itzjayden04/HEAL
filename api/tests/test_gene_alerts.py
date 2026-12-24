"""GET /pgx/alerts: who has genes that change prescribing, and what HEAL has done about it. No database needed."""

import os

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from app.models import Approval, Patient  # noqa: E402
from app.routers import clinical  # noqa: E402
from app.routers.clinical import gene_alerts  # noqa: E402


class Rows(list):
    def all(self):
        return self


class FakeDb:
    def __init__(self, patients, drafts, sent):
        self.answers, self.sent = [Rows(patients), Rows(drafts)], sent

    def scalars(self, _):
        return self.answers.pop(0)

    def scalar(self, _):
        return self.sent


def test_gene_alerts_list_blocks_first_and_count_the_impact(monkeypatch):
    monkeypatch.setattr(clinical, "actor", lambda *_: ("Pharm P", "pharmacist"))

    def pt(i, name, pgx):
        return Patient(id=i, full_name=name, mrn=f"M{i}", sex="F", allergies=[], pgx=pgx)

    def draft(status, unsafe):
        return Approval(action="medication_order", status=status, payload={"contraindicated": unsafe})

    out = gene_alerts(FakeDb(
        [pt(1, "Ali", [{"gene": "CYP2C19", "result": "poor metabolizer"}]), pt(2, "Zara", [{"gene": "HLA-B*15:02", "result": "positive"}]),
         pt(3, "Mei", [{"gene": "HLA-B*15:02", "result": "negative"}]), pt(4, "Raj", [])],
        [draft("rejected", True), draft("pending", True), draft("approved", False)], 2))
    assert [(a["patient_id"], a["block"]) for a in out["alerts"]] == [(2, True), (1, False)]
    assert "carbamazepine" in out["alerts"][0]["items"][0]["drugs"]
    assert out["impact"] == {"genotyped": 3, "actionable": 2, "pharmacy_alerts": 2, "unsafe_drafts_flagged": 2, "unsafe_drafts_stopped": 1}
