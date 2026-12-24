import pytest

from app import kit
from app.dosing import DosingError, allergy_status, compute_dose, safety_now
from app.models import FormularyDrug, Patient


def drug(**kw):
    base = dict(name="X", drug_class="c", route="IV", frequency="q8h", unit="mg", dose_per_kg=None, fixed_dose=None,
                max_single_dose=1000, max_daily_dose=None, renal_egfr_threshold=None, renal_factor=None,
                round_to=1, allergy_group=None)
    base.update(kw)
    return FormularyDrug(**base)


def patient(**kw):
    base = dict(weight_kg=70, egfr=90, allergies=[])
    base.update(kw)
    return Patient(**base)


def asked(p=None, **kw):
    """A patient whose allergies have been confirmed at the front desk."""
    return patient(profile={"allergies_confirmed": True}, **kw)


def states(r):
    return {c["key"]: c["state"] for c in (r.checks if hasattr(r, "checks") else r["checks"])}


def note(r, key):
    return next(c["note"] for c in (r.checks if hasattr(r, "checks") else r["checks"]) if c["key"] == key)


def test_weight_based_is_capped_and_rounded():
    r = compute_dose(drug(dose_per_kg=15, max_single_dose=1000, round_to=50), patient(weight_kg=70))
    assert r.dose == 1000  # 1050 capped


def test_renal_adjustment():
    r = compute_dose(drug(dose_per_kg=15, max_single_dose=2000, renal_egfr_threshold=50, renal_factor=0.5,
                          round_to=250), patient(weight_kg=70, egfr=28))
    assert r.dose == 500  # 1050 * 0.5 = 525 -> 500


def test_renal_contraindication():
    r = compute_dose(drug(fixed_dose=500, renal_egfr_threshold=30, renal_factor=0), patient(egfr=20))
    assert r.contraindicated and r.dose is None


def test_allergy_blocks():
    r = compute_dose(drug(fixed_dose=500, allergy_group="penicillin"), patient(allergies=["Penicillin"]))
    assert r.contraindicated and r.dose is None


def test_deterministic():
    d, p = drug(dose_per_kg=0.1, max_single_dose=10, round_to=0.5), patient(weight_kg=63)
    assert compute_dose(d, p).as_dict() == compute_dose(d, p).as_dict()


def test_missing_weight_errors():
    with pytest.raises(DosingError):
        compute_dose(drug(dose_per_kg=15), patient(weight_kg=None))


# ---------------------------------------------------------------- the three checks, as data

def test_the_three_checks_come_back_in_a_fixed_order():
    r = compute_dose(drug(fixed_dose=500), asked())
    assert [c["key"] for c in r.checks] == ["genes", "kidneys", "allergy"]
    assert [c["state"] for c in r.checks] == ["no_rule", "no_rule", "clear"]
    assert all(c["note"] for c in r.checks)
    assert r.as_dict()["checks"] == r.checks


def test_an_allergy_block_leaves_the_other_two_checks_not_run():
    r = compute_dose(drug(fixed_dose=500, allergy_group="penicillin"), asked(allergies=["Penicillin"]))
    assert r.contraindicated
    assert states(r) == {"genes": "skipped", "kidneys": "skipped", "allergy": "blocked"}


def test_a_gene_block_leaves_the_kidney_check_not_run():
    r = compute_dose(drug(name="Carbamazepine", fixed_dose=100, renal_egfr_threshold=30, renal_factor=0.5),
                     asked(egfr=20, pgx=[{"gene": "HLA-B*15:02", "result": "positive"},
                                         {"gene": "HLA-A*31:01", "result": "negative"}]))
    assert states(r) == {"genes": "blocked", "kidneys": "skipped", "allergy": "clear"}


def test_a_kidney_dose_cut_is_reported_as_lowered():
    r = compute_dose(drug(fixed_dose=500, renal_egfr_threshold=30, renal_factor=0.5, round_to=50), asked(egfr=20))
    assert r.dose == 250 and states(r)["kidneys"] == "lowered"
    assert "20" in note(r, "kidneys")


def test_no_egfr_on_record_is_not_checked():
    r = compute_dose(drug(fixed_dose=500, renal_egfr_threshold=30, renal_factor=0.5), asked(egfr=None))
    assert states(r)["kidneys"] == "not_checked"


def test_a_missing_gene_result_is_reported_even_when_another_gene_is_a_problem():
    half = asked(pgx=[{"gene": "HLA-A*31:01", "result": "positive"}])  # HLA-B*15:02 was never tested
    r = compute_dose(drug(name="Carbamazepine", fixed_dose=100), half)
    assert states(r)["genes"] == "caution"
    assert "HLA-B*15:02" in note(r, "genes")
    assert any("HLA-B*15:02" in w for w in r.warnings)


def test_no_gene_result_at_all_is_not_checked_and_says_so_in_the_warnings():
    r = compute_dose(drug(name="Carbamazepine", fixed_dose=100), asked())
    assert states(r)["genes"] == "not_checked"
    assert any("not checked yet" in w.lower() for w in r.warnings)
    assert not r.contraindicated


def test_gene_results_on_record_with_no_rule_hit_are_clear():
    r = compute_dose(drug(name="Carbamazepine", fixed_dose=100),
                     asked(pgx=[{"gene": "HLA-B*15:02", "result": "negative"},
                                {"gene": "HLA-A*31:01", "result": "negative"}]))
    assert states(r)["genes"] == "clear"


# ---------------------------------------------------------------- allergies, one table for every screen

def test_allergy_status_reads_the_record():
    assert allergy_status(patient(allergies=["Penicillin"])) == "recorded"
    assert allergy_status(asked()) == "none_confirmed"
    assert allergy_status(patient()) == "not_confirmed"


def test_allergies_never_confirmed_is_not_checked_yet():
    assert states(compute_dose(drug(fixed_dose=500), patient()))["allergy"] == "not_checked"


def test_the_allergy_match_ignores_case():
    d = drug(name="Amoxicillin", drug_class="Penicillin", fixed_dose=500, allergy_group="penicillin")
    for recorded in ("penicillin", "Penicillin", "PENICILLIN"):
        assert compute_dose(d, patient(allergies=[recorded])).contraindicated


def test_a_cephalosporin_allergy_blocks_by_class_when_the_row_has_no_allergy_group():
    cef = drug(name="Ceftriaxone", drug_class="Cephalosporin", fixed_dose=2000, allergy_group=None)
    r = compute_dose(cef, patient(allergies=["Cephalosporin"]))
    assert r.contraindicated and states(r)["allergy"] == "blocked"


def test_penicillin_and_cephalosporin_cross_react_as_a_caution_both_ways():
    cef = drug(name="Ceftriaxone", drug_class="Cephalosporin", fixed_dose=2000, allergy_group=None)
    amox = drug(name="Amoxicillin", drug_class="Penicillin", fixed_dose=500, allergy_group="penicillin")
    a = compute_dose(cef, patient(allergies=["Penicillin"]))
    b = compute_dose(amox, patient(allergies=["Cephalosporin"]))
    assert not a.contraindicated and states(a)["allergy"] == "caution"
    assert not b.contraindicated and states(b)["allergy"] == "caution"
    assert any("reaction" in w.lower() for w in a.warnings)  # never a silent pass


def test_codeine_or_opioid_blocks_codeine_and_cautions_the_other_opioids():
    rec = patient(allergies=["Codeine or opioid"])
    cod = compute_dose(drug(name="Codeine", drug_class="Opioid", fixed_dose=30, allergy_group="codeine"), rec)
    assert cod.contraindicated and states(cod)["allergy"] == "blocked"
    mor = compute_dose(drug(name="Morphine IV", drug_class="Opioid", dose_per_kg=0.1, max_single_dose=10,
                            round_to=0.5), rec)
    assert not mor.contraindicated and states(mor)["allergy"] == "caution"
    assert any("Codeine or opioid" in w for w in mor.warnings)


def test_nsaid_sulfa_and_aspirin_are_handled():
    ibu = drug(name="Ibuprofen", drug_class="NSAID", fixed_dose=400, allergy_group="nsaid")
    asa = drug(name="Aspirin", drug_class="Antiplatelet", fixed_dose=300, allergy_group="nsaid")
    cotrim = drug(name="Co-trimoxazole", drug_class="Sulfonamide", fixed_dose=960, allergy_group="sulfa")
    furo = drug(name="Furosemide IV", drug_class="Loop diuretic", fixed_dose=40, allergy_group="sulfa")
    assert compute_dose(ibu, patient(allergies=["NSAID"])).contraindicated
    assert compute_dose(asa, patient(allergies=["NSAID"])).contraindicated     # aspirin is an NSAID
    assert compute_dose(asa, patient(allergies=["Aspirin"])).contraindicated
    assert states(compute_dose(ibu, patient(allergies=["Aspirin"])))["allergy"] == "caution"
    assert compute_dose(cotrim, patient(allergies=["Sulfa"])).contraindicated
    assert compute_dose(furo, patient(allergies=["sulfa"])).contraindicated    # blocked today, still blocked


def test_an_allergy_to_something_else_leaves_the_check_clear():
    r = compute_dose(drug(name="Paracetamol IV", drug_class="Analgesic", fixed_dose=1000),
                     patient(allergies=["Peanut", "Latex", "Iodine contrast"]))
    assert states(r)["allergy"] == "clear" and not r.warnings


def test_a_free_text_allergy_to_this_very_medicine_still_blocks():
    r = compute_dose(drug(name="Metformin", drug_class="Biguanide", fixed_dose=500), patient(allergies=["metformin"]))
    assert r.contraindicated


# ---------------------------------------------------------------- the daily maximum

def test_a_dose_over_the_daily_maximum_is_a_warning_not_a_block():
    ond = drug(name="Ondansetron", frequency="every 6 h", dose_per_kg=0.15, max_single_dose=8, max_daily_dose=24)
    r = compute_dose(ond, asked(weight_kg=90))
    assert r.dose == 8 and not r.contraindicated
    assert any("a day" in w and "32" in w for w in r.warnings)
    once = drug(name="Ondansetron", frequency="every 24 h", dose_per_kg=0.15, max_single_dose=8, max_daily_dose=24)
    assert not any("a day" in w for w in compute_dose(once, asked(weight_kg=90)).warnings)


# ---------------------------------------------------------------- the live re-check routes use

def test_safety_now_blocks_when_the_order_cannot_be_re_checked():
    s = safety_now(None, patient(), 500)
    assert s["blocked"] and s["reasons"] == ["HEAL can't re-check this order."]
    assert [c["key"] for c in s["checks"]] == ["genes", "kidneys", "allergy"] and s["checked_at"]
    assert safety_now(drug(fixed_dose=500), None, 500)["blocked"]


def test_safety_now_calls_a_dose_the_record_no_longer_gives_stale():
    d = drug(name="Paracetamol IV", dose_per_kg=15, max_single_dose=1000, max_daily_dose=4000,
             renal_egfr_threshold=30, renal_factor=0.75, round_to=50)
    p = asked(weight_kg=70, egfr=20)  # drafted at 1000 when the eGFR was 90, the record now gives 750
    s = safety_now(d, p, 1000)
    assert s["stale"] and not s["blocked"] and any("750" in r for r in s["reasons"])
    assert safety_now(d, p, 750)["stale"] is False
    assert safety_now(d, p, 1000, own_dose=True)["stale"] is False  # the doctor chose this dose deliberately
    assert safety_now(d, p, None)["stale"] is False


def test_safety_now_reports_a_block_with_its_reason_and_its_checks():
    d = drug(name="Amoxicillin", drug_class="Penicillin", fixed_dose=500, allergy_group="penicillin")
    s = safety_now(d, patient(allergies=["Penicillin"]), 500)
    assert s["blocked"] and s["reasons"] and states(s)["allergy"] == "blocked"
    assert s["checked_at"]


def test_safety_now_blocks_an_order_heal_cannot_work_out_a_dose_for():
    """No weight on record for a weight-based medicine: nothing can be derived, so nothing may go ahead."""
    d = drug(name="Paracetamol IV", dose_per_kg=15, max_single_dose=1000, renal_egfr_threshold=30, renal_factor=0.75)
    s = safety_now(d, asked(weight_kg=None, egfr=90), 1000)
    assert s["blocked"] is True
    assert any("no recorded weight" in r for r in s["reasons"])
    assert states(s)["kidneys"] != "clear"  # no dose was derived, so the kidney dose was never checked
    assert "not checked" in note(s, "kidneys").lower()
    assert states(s)["allergy"] == "clear"  # this one really did run
    assert s["checked_at"]


def test_safety_now_keeps_the_kidney_block_when_the_dose_cannot_be_worked_out():
    d = drug(name="Gabapentin", dose_per_kg=5, renal_egfr_threshold=30, renal_factor=0)
    s = safety_now(d, asked(weight_kg=None, egfr=20), 300)
    assert s["blocked"] and states(s)["kidneys"] == "blocked"
    assert any("below 30" in r for r in s["reasons"])


# ---------------------------------------------------------------- the pharmacy tool reads the same rules

class FakeCtx:
    def __init__(self, p, drugs):
        self.p, self.drugs = p, drugs

    def get(self, model, ident):
        return self.p if ident == self.p.id else None

    def select(self, stmt):
        return self.drugs


def test_pharmacy_safety_check_agrees_with_compute_dose_on_an_allergy():
    amox = drug(name="Amoxicillin", drug_class="Penicillin", fixed_dose=500, allergy_group="penicillin")
    for recorded in (["penicillin"], ["Penicillin"], ["PENICILLIN"]):
        p = Patient(id=1, full_name="Sample", allergies=recorded, egfr=90, weight_kg=70, pgx=[])
        out = kit.safety_check(FakeCtx(p, [amox]), 1, "Amoxicillin")["results"][0]
        assert any("Blocked" in f for f in out["flags"])
        assert compute_dose(amox, p).contraindicated


def test_pharmacy_safety_check_covers_genes_and_never_claims_an_untested_gene_is_fine():
    cbz = drug(name="Carbamazepine", drug_class="Anticonvulsant", fixed_dose=100)
    p = Patient(id=1, full_name="Sample", allergies=[], egfr=90, weight_kg=70, pgx=[])
    out = kit.safety_check(FakeCtx(p, [cbz]), 1, "Carbamazepine")["results"][0]
    assert any("Not checked yet" in f and "HLA-B*15:02" in f for f in out["flags"])
    assert not any("no allergy" in f for f in out["flags"])
    p.pgx = [{"gene": "HLA-B*15:02", "result": "positive"}]
    blocked = kit.safety_check(FakeCtx(p, [cbz]), 1, "Carbamazepine")["results"][0]
    assert any("Blocked" in f for f in blocked["flags"])
    assert [c["key"] for c in blocked["checks"]] == ["genes", "kidneys", "allergy"]


def test_pharmacy_safety_check_says_so_when_everything_is_clear():
    para = drug(name="Paracetamol PO", drug_class="Analgesic", fixed_dose=1000)
    p = Patient(id=1, full_name="Sample", allergies=[], egfr=90, weight_kg=70, pgx=[],
                profile={"allergies_confirmed": True})
    out = kit.safety_check(FakeCtx(p, [para]), 1, "Paracetamol")["results"][0]
    assert out["flags"] == ["no allergy, gene or kidney problem found"]


class WardCtx:
    """Just enough context for ward.med_round: rows by type and by id. The test gives only the rows that matter."""

    def __init__(self, *rows):
        self.rows = rows

    def get(self, model, ident):
        return next((r for r in self.rows if isinstance(r, model) and r.id == ident), None)

    def select(self, stmt):
        entity = stmt.column_descriptions[0]["entity"]
        return [r for r in self.rows if isinstance(r, entity)]


def test_the_medicine_round_list_says_whether_the_allergies_were_ever_asked():
    """An empty list beside a bed reads as 'no allergies'. The round list has to say which of the three it is."""
    from app.models import Bed, Encounter

    def row(p):
        bed = Bed(id=2, label="W1-02", ward="Ward 1", bed_type="general", status="occupied")
        enc = Encounter(id=5, patient_id=p.id, status="admitted", department="ward", bed_id=2)
        return kit.med_round(WardCtx(bed, enc, p))[0]

    never_asked = row(Patient(id=1, full_name="Sample", allergies=[], egfr=90, weight_kg=70, pgx=[]))
    assert never_asked["allergy_status"] == "not_confirmed"
    confirmed = row(Patient(id=1, full_name="Sample", allergies=[], egfr=90, weight_kg=70, pgx=[],
                            profile={"allergies_confirmed": True}))
    assert confirmed["allergy_status"] == "none_confirmed"
    recorded = row(Patient(id=1, full_name="Sample", allergies=["Penicillin"], egfr=90, weight_kg=70, pgx=[]))
    assert recorded["allergy_status"] == "recorded" and recorded["allergies"] == ["Penicillin"]
