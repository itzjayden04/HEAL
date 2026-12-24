"""Who may see, sign, file and move what. The server decides, not only the screens. No database needed."""

import asyncio
import base64
import os
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi import HTTPException  # noqa: E402

from app.models import Approval, AuditLog, ClinicalNote, Encounter, Patient, Task  # noqa: E402
from app.routers import clinical  # noqa: E402
from app.schemas import RegisterIn, TaskPatch, VitalsIn  # noqa: E402
from tests.test_signoff import FakeDb, sign_in  # noqa: E402,F401

NOW = datetime(2026, 12, 20, 9, 0, tzinfo=timezone.utc)
FIX = Path(__file__).parent / "fixtures"
POSITIVE = {"gene": "HLA-B*15:02", "result": "positive", "source": "genotype-real.pdf"}


def refused(status, fn, *args):
    with pytest.raises(HTTPException) as e:
        fn(*args)
    assert e.value.status_code == status, e.value.detail
    return e.value.detail


def person(**kw):
    return Patient(**{**dict(id=21, mrn="HEAL-PGX1", full_name="Nur Izzati binti Hassan", sex="F", date_of_birth=date(1992, 3, 18),
                             weight_kg=58, egfr=110, allergies=["penicillin"], pgx=[POSITIVE], phone="+60 12",
                             profile={"payer": "Self pay"}), **kw})


def visit(**kw):
    return Encounter(**{**dict(id=3, patient_id=21, encounter_type="ED", department="ed", status="waiting", vitals={},
                               arrived_at=NOW, stay={}), **kw})


# ---------------------------------------------------------------- moving tasks
def job(**kw):
    return Task(**{**dict(id=11, title="Clean bed 4", department="ward", assigned_role="ward_nurse", encounter_id=3, status="pending",
                          tier="T1", depends_on=[], payload={"requested_by": "Dr A"}), **kw})


def test_another_team_cannot_move_a_task(sign_in):
    sign_in("housekeeping")
    t = job()
    db = FakeDb(t)
    for status in ("in_progress", "done"):
        refused(403, clinical.update_task, 11, TaskPatch(status=status), db)
    assert t.status == "pending" and not db.of(AuditLog)


@pytest.mark.parametrize("role,name", [("ward_nurse", "Nurse"), ("physician", "Dr A"), ("admin", "Admin")])
def test_the_team_the_asker_and_admin_can_move_a_task(sign_in, role, name):
    sign_in(role, name)
    t = job()
    clinical.update_task(11, TaskPatch(status="done"), FakeDb(t, visit(), person()))
    assert t.status == "done"


def test_a_task_with_no_role_belongs_to_its_department(sign_in):
    """The discharge steps Olive holds have no role: the ward ticks them off on the Discharges page."""
    t = job(assigned_role=None, assigned_agent="ward_agent", payload={})
    sign_in("porter")
    refused(403, clinical.update_task, 11, TaskPatch(status="done"), FakeDb(t))
    sign_in("ward_nurse")
    assert clinical.update_task(11, TaskPatch(status="done"), FakeDb(t)).status == "done"


def test_anyone_can_star_a_task_or_plan_it(sign_in):
    sign_in("housekeeping")
    t = clinical.update_task(11, TaskPatch(starred=True, my_day=date(2026, 12, 20)), FakeDb(job()))
    assert t.payload["starred_by"] == ["housekeeping"] and t.payload["my_day"] == {"housekeeping": "2026-12-20"}


# ---------------------------------------------------------------- signing, vitals, handover
def note(**kw):
    return ClinicalNote(**{**dict(id=5, encounter_id=3, department="ed", kind="diagnosis_compare", title="Diagnostic reasoning",
                                  body="As drafted", drafted_by_agent="ed_scribe", requested_by="Dr A", status="draft"), **kw})


@pytest.mark.parametrize("role", ["housekeeping", "ed_nurse", "pharmacist", "admin"])
def test_only_the_drafter_or_their_work_type_signs_a_note(sign_in, role):
    sign_in(role)
    n = note()
    db = FakeDb(n)
    refused(403, clinical.sign_note, 5, {"body": "Changed"}, db)
    assert n.status == "draft" and n.body == "As drafted" and not db.of(AuditLog)


@pytest.mark.parametrize("role,name", [("ed_physician", "Dr B"), ("surgeon", "Dr A")])
def test_the_person_who_asked_or_the_same_work_type_signs(sign_in, role, name):
    sign_in(role, name)
    n = note()
    db = FakeDb(n)
    clinical.sign_note(5, None, db)
    assert n.status == "signed" and n.signed_by == name and ClinicalNote in db.locked


def test_a_note_an_extra_agent_drafted_is_signed_by_the_work_type_it_drafted_for(sign_in):
    """An ED physician's team is the ED scribe AND the pharmacy agent, so both drafts are theirs to sign."""
    sign_in("ed_physician", "Dr B")  # a colleague, not the one who asked
    n = note(drafted_by_agent="pharmacy_agent")
    db = FakeDb(n)
    clinical.sign_note(5, None, db)
    assert n.status == "signed" and n.signed_by == "Dr B"


@pytest.mark.parametrize("role", ["housekeeping", "ward_nurse", "surgeon", "admin"])
def test_a_borrowed_agents_draft_still_keeps_everyone_else_out(sign_in, role):
    sign_in(role)
    n = note(drafted_by_agent="pharmacy_agent")
    db = FakeDb(n)
    refused(403, clinical.sign_note, 5, None, db)
    assert n.status == "draft" and not db.of(AuditLog)


@pytest.mark.parametrize("role,ok", [("ed_nurse", True), ("ward_nurse", True), ("physician", True), ("ems_dispatcher", True),
                                     ("housekeeping", False), ("billing", False), ("reception", False), ("porter", False)])
def test_who_records_vitals(sign_in, role, ok):
    sign_in(role)
    e = visit()
    if ok:
        clinical.record_vitals(3, VitalsIn(vitals={"hr": 80}), FakeDb(e))
    else:
        refused(403, clinical.record_vitals, 3, VitalsIn(vitals={"hr": 80}), FakeDb(e))
    assert e.vitals == ({"hr": 80} if ok else {})


@pytest.mark.parametrize("role,ok", [("ward_nurse", True), ("icu_nurse", True), ("midwife", True), ("housekeeping", False),
                                     ("reception", False), ("physician", False)])
def test_a_handover_is_given_by_a_nurse(sign_in, role, ok):
    sign_in(role)
    db = FakeDb(visit(), person())
    body = clinical.HandoverIn(sbar={"Situation": "Day 2"})
    if ok:
        assert clinical.give_handover(3, body, db)["status"] == "signed"
    else:
        refused(403, clinical.give_handover, 3, body, db)
        assert not db.added


# ---------------------------------------------------------------- work types that never handle patients
def test_patients_load_for_every_role_without_clinical_details_where_not_allowed(sign_in):
    for role in ("housekeeping", "cssd", "biomedical", "stores", "quality"):
        sign_in(role)
        db = FakeDb(person())
        for p in (clinical.list_patients(db)[0], clinical.get_patient(21, db)):
            d = p.model_dump()
            assert (d["id"], d["mrn"], d["full_name"]) == (21, "HEAL-PGX1", "Nur Izzati binti Hassan")
            assert d["allergies"] == [] and d["allergy_status"] is None  # claims nothing about a list it is hiding
            assert all(d[k] is None for k in ("weight_kg", "egfr", "pgx", "phone", "profile"))


def test_clinical_roles_see_the_allergy_status(sign_in):
    sign_in("ward_nurse")

    def status(**kw):
        return clinical.get_patient(21, FakeDb(person(**kw))).allergy_status

    assert status() == "recorded" and status(allergies=[]) == "not_confirmed"
    assert status(allergies=[], profile={"allergies_confirmed": {"by": "Reception", "at": "2026-12-20"}}) == "none_confirmed"


def test_hidden_roles_get_no_orders_and_no_gene_alerts(sign_in):
    a = Approval(id=6, action="medication_order", tool="pharmacy.suggest_dose", status="pending", required_role="ed_physician",
                 requested_by_agent="pharmacy_agent", patient_id=21, encounter_id=3, created_at=NOW, rationale="HLA-B*15:02",
                 payload={"drug": "Carbamazepine", "dose": 100, "warnings": ["Genes: HLA-B*15:02 positive"]})
    sign_in("housekeeping")
    db = FakeDb(a, person())
    assert clinical.list_approvals("", None, db) == []
    out = clinical.gene_alerts(db)
    assert out["alerts"] == [] and out["impact"]["genotyped"] == 1
    sign_in("ed_physician")
    assert [x.id for x in clinical.list_approvals("", None, db)] == [6] and clinical.gene_alerts(db)["alerts"]


# ---------------------------------------------------------------- "no known allergies" is a statement someone made
def register(db, **kw):
    clinical.register_patient(RegisterIn(**{**dict(full_name="Lim Wei Ling", date_of_birth=date(1990, 4, 2), sex="F",
                                                   chief_complaint="Knee"), **kw}), db)
    return db.of(Patient)[0]


def test_registration_records_who_confirmed_no_allergies(sign_in):
    sign_in("reception", "Aina")
    p = register(FakeDb(), allergies_confirmed=True, profile={"payer": "Self pay"})
    assert p.profile["allergies_confirmed"]["by"] == "Aina" and p.profile["allergies_confirmed"]["at"]
    assert p.profile["payer"] == "Self pay"
    # Not asked is not confirmed, and the free-form profile cannot claim it without a name.
    assert "allergies_confirmed" not in register(FakeDb(), profile={"allergies_confirmed": True}).profile


def test_editing_the_profile_keeps_the_allergy_confirmation(sign_in):
    sign_in("reception")
    kept = {"by": "Aina", "at": "2026-12-20"}
    p = person(allergies=[], profile={"allergies_confirmed": kept, "payer": "Self pay"})
    out = clinical.update_profile(21, clinical.ProfileIn(answers={"payer": None, "allergies_confirmed": None}), FakeDb(p))
    assert p.profile == {"allergies_confirmed": kept} and out.allergy_status == "none_confirmed"


# ---------------------------------------------------------------- filing a gene report
def upload(db, text=None, *, file=None, **kw):
    data = (FIX / file).read_bytes() if file else text.encode()
    body = clinical.GenotypeIn(name=file or "report.txt", mime="application/pdf" if file else "text/plain",
                               data=base64.b64encode(data).decode(), **kw)
    return asyncio.run(clinical.record_genotype(21, body, db))


OURS = "Patient: Nur  Izzati binti HASSAN\nHLA-B*15:02 Not detected"


@pytest.mark.parametrize("role", ["housekeeping", "porter", "reception", "billing", "food_services"])
def test_gene_reports_are_not_filed_by_other_teams(sign_in, role):
    sign_in(role)
    p = person(pgx=[])
    refused(403, upload, FakeDb(p), OURS)
    assert p.pgx == []


@pytest.mark.parametrize("role", ["ed_physician", "psychiatrist", "pharmacist", "lab_tech", "pathologist"])
def test_doctors_pharmacy_and_the_laboratory_file_gene_reports(sign_in, role):
    sign_in(role)
    p = person(pgx=[])
    assert upload(FakeDb(p), OURS)["found"][0]["result"] == "negative" and p.pgx


@pytest.mark.parametrize("file,name,mrn", [("genotype-nur-izzati.pdf", "Nur Izzati binti Hassan", "HEAL-PGX1"),
                                           ("genotype-lee-chee-keong.pdf", "Lee Chee Keong", "HEAL-PGX2"),
                                           ("genotype-kumaresan.pdf", "Kumaresan a/l Muthu", "HEAL-PGX3")])
def test_the_sample_reports_file_on_their_own_patient_only(sign_in, file, name, mrn):
    sign_in("ed_physician")
    assert upload(FakeDb(person(full_name=name, mrn=mrn, pgx=[])), file=file)["found"]
    other = person(full_name="Someone Else", mrn="HEAL-1004", pgx=[])
    with pytest.raises(HTTPException) as e:
        upload(FakeDb(other), file=file)
    assert e.value.status_code == 422 and "does not name this patient" in e.value.detail and other.pgx == []


@pytest.mark.parametrize("text,ok", [
    ("MRN heal-pgx1\nHLA-B*15:02 Positive", True),
    ("MRN: HEAL-PGX10\nHLA-B*15:02 Positive", False),  # a longer number is another patient
    ("Patient: Nur Izzati binti Hassan MRN: HEAL-2044\nHLA-B*15:02 Positive", False),  # same name, another person
    ("HLA-B*15:02 Positive", False),
])
def test_the_report_must_name_this_patient(sign_in, text, ok):
    sign_in("lab_tech")
    p = person(pgx=[])
    if ok:
        assert upload(FakeDb(p), text)["pgx"]
    else:
        refused(422, upload, FakeDb(p), text)
        assert p.pgx == []


def test_a_risk_result_spelt_another_way_is_still_protected(sign_in):
    sign_in("lab_tech")
    p = person(pgx=[{**POSITIVE, "gene": "hla-b *15:02"}])
    refused(409, upload, FakeDb(p), OURS)
    assert p.pgx[0]["result"] == "positive"


def test_a_risk_result_is_not_replaced_without_confirming(sign_in):
    sign_in("lab_tech")
    p = person()
    db = FakeDb(p)
    said = refused(409, upload, db, OURS)
    assert "HLA-B*15:02 positive" in said and "genotype-real.pdf" in said and p.pgx == [POSITIVE]
    assert [x.action for x in db.of(AuditLog)] == ["patient.genotype_refused"] and db.commits == 1
    upload(db, OURS, confirm_replace=True)
    assert p.pgx[0]["result"] == "negative"
    log = db.of(AuditLog)[-1]
    assert log.action == "patient.genotype_recorded"
    assert log.details["replaced"] == [{"from": "HLA-B*15:02 positive", "source": "genotype-real.pdf", "to": "HLA-B*15:02 negative"}]
