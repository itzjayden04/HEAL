"""GET /formulary: the medicine list, and the same list checked against one patient. No database needed.

The medicine picker used to keep its own copy of the allergy rule and missed every cross-reaction. One source of
truth lives in app/dosing.py, so the server answers the question instead.
"""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi import HTTPException  # noqa: E402

from app.models import FormularyDrug, Patient  # noqa: E402
from app.routers import clinical  # noqa: E402
from tests.test_signoff import FakeDb, sign_in  # noqa: E402,F401


def med(name, cls, **kw):
    return FormularyDrug(**{**dict(id=abs(hash(name)) % 9999, name=name, drug_class=cls, route="IV", frequency="every 8 h",
                                   unit="mg", dose_per_kg=None, fixed_dose=500, max_single_dose=2000, max_daily_dose=4000,
                                   renal_egfr_threshold=None, renal_factor=None, round_to=1, allergy_group=None), **kw})


AMOX = med("Amoxicillin", "Penicillin", allergy_group="penicillin")
CEF = med("Ceftriaxone", "Cephalosporin")
CBZ = med("Carbamazepine", "Anticonvulsant", route="PO", frequency="every 12 h")
PARA = med("Paracetamol PO", "Analgesic", route="PO")
SHELF = [AMOX, CEF, CBZ, PARA]


def person(**kw):
    return Patient(**{**dict(id=21, mrn="HEAL-PGX1", full_name="Sample", sex="F", weight_kg=60, egfr=90,
                             allergies=[], pgx=[]), **kw})


def shelf(*rows):
    return FakeDb(*SHELF, *rows)


def by_name(out):
    return {d.name: d for d in out}


def checks(drug_out):
    return {c["key"]: c for c in drug_out.for_patient["checks"]}


def test_the_formulary_on_its_own_is_unchanged(sign_in):
    sign_in("ed_physician")
    out = clinical.list_formulary(None, shelf(person(allergies=["Penicillin"])))
    assert {d.name for d in out} == {"Amoxicillin", "Carbamazepine", "Ceftriaxone", "Paracetamol PO"}
    assert all(d.for_patient is None for d in out)
    assert by_name(out)["Carbamazepine"].gene_rules == ["HLA-A*31:01", "HLA-B*15:02"]


def test_a_patient_gets_the_allergy_table_the_server_already_uses(sign_in):
    sign_in("ed_physician")
    out = by_name(clinical.list_formulary(21, shelf(person(allergies=["Penicillin"], profile={"allergies_confirmed": True}))))

    amox = checks(out["Amoxicillin"])["allergy"]
    assert amox["state"] == "blocked" and "Penicillin" in amox["note"]
    assert out["Amoxicillin"].for_patient["state"] == "blocked"

    cef = checks(out["Ceftriaxone"])["allergy"]  # the cross-reaction the old exact-string rule missed
    assert cef["state"] == "caution" and "Ceftriaxone" in cef["note"]
    assert out["Ceftriaxone"].for_patient["state"] == "caution"

    assert checks(out["Paracetamol PO"])["allergy"]["state"] == "clear"
    assert out["Paracetamol PO"].for_patient["state"] == "clear"


def test_every_medicine_reports_all_three_checks_and_says_when_there_is_no_rule(sign_in):
    sign_in("pharmacist")
    db = shelf(person(profile={"allergies_confirmed": True}))
    out = by_name(clinical.list_formulary(21, db))
    assert db.queries == 2  # the picker opens often: the patient once and the medicines once, never one a drug
    for d in out.values():
        assert [c["key"] for c in d.for_patient["checks"]] == ["genes", "kidneys", "allergy"]
        assert all(c["note"] for c in d.for_patient["checks"])
        assert d.for_patient["patient_id"] == 21
    assert checks(out["Paracetamol PO"])["genes"]["state"] == "no_rule"  # reported, never left out
    assert checks(out["Paracetamol PO"])["kidneys"]["state"] == "no_rule"


def test_what_was_never_checked_is_never_reported_as_clear(sign_in):
    sign_in("ed_physician")
    out = by_name(clinical.list_formulary(21, shelf(person())))  # nobody asked about allergies, no gene results
    assert checks(out["Paracetamol PO"])["allergy"]["state"] == "not_checked"
    assert out["Paracetamol PO"].for_patient["state"] == "not_checked"
    cbz = checks(out["Carbamazepine"])["genes"]
    assert cbz["state"] == "not_checked" and "HLA-B*15:02" in cbz["note"]
    assert out["Carbamazepine"].for_patient["state"] == "not_checked"
    kidneys = checks(out["Carbamazepine"])["kidneys"]
    assert kidneys["state"] == "no_rule"


def test_a_missing_egfr_is_not_checked_rather_than_clear(sign_in):
    sign_in("ed_physician")
    renal = med("Gabapentin", "Anticonvulsant", route="PO", renal_egfr_threshold=30, renal_factor=0.5)
    db = FakeDb(renal, person(egfr=None, profile={"allergies_confirmed": True}))
    out = by_name(clinical.list_formulary(21, db))
    assert checks(out["Gabapentin"])["kidneys"]["state"] == "not_checked"
    assert out["Gabapentin"].for_patient["state"] == "not_checked"


@pytest.mark.parametrize("role", ["housekeeping", "cssd", "biomedical", "stores", "quality"])
def test_a_work_type_that_never_handles_patients_gets_the_plain_formulary(sign_in, role):
    sign_in(role)
    db = shelf(person(allergies=["Penicillin"]))
    out = clinical.list_formulary(21, db)
    assert {d.name for d in out} == {"Amoxicillin", "Carbamazepine", "Ceftriaxone", "Paracetamol PO"}
    assert all(d.for_patient is None for d in out)


def test_an_unknown_patient_is_not_answered_with_a_clear_list(sign_in):
    sign_in("ed_physician")
    with pytest.raises(HTTPException) as e:
        clinical.list_formulary(999, shelf(person()))
    assert e.value.status_code == 404
