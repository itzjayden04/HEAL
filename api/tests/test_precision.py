"""Precision prescribing, the GOOD part: risk scores, the pharmacy gene alert, patients like mine, the combined
card and the Liaison intent. No database needed."""

from datetime import date, datetime, timezone

from app import cohort, pgx, precision, tools  # noqa: F401  (tools registers everything)
from app.autonomy import REGISTRY
from app.calc import CALC_BY_NAME
from app.hospital import ROLE_BY_NAME, agent_rows, tool_rows
from app.liaison.classifier import keyword_classify
from app.models import Encounter, Patient

FORMULARY = ["Carbamazepine", "Gabapentin", "Paracetamol PO", "Ticagrelor"]


def test_cha2ds2vasc_and_hasbled():
    score = CALC_BY_NAME["assist.cha2ds2vasc"].fn
    assert score({"age": 72, "sex": "F", "hypertension": True, "diabetes": True})["score"] == 4
    alone = score({"age": 50, "sex": "F"})  # female sex alone is a modifier, not a reason to treat
    assert alone["score"] == 1 and alone["band"] == "Low risk"
    assert score({"age": 80, "sex": "M"})["band"] == "High risk"  # age 75+ is 2 points
    bleed = CALC_BY_NAME["assist.hasbled"].fn({"age": 70, "drugs": True, "labile_inr": True})
    assert bleed["score"] == 3 and bleed["band"] == "High risk"
    assert "Labile INR" in bleed["actions"][0] and "Antiplatelet or NSAID" in bleed["actions"][0]
    for role in ("physician", "pharmacist"):
        assert {"assist.cha2ds2vasc", "assist.hasbled"} <= set(ROLE_BY_NAME[role].tools)


def test_gene_alert_lists_only_results_that_change_prescribing():
    results = [{"gene": "HLA-B*15:02", "result": "positive"}, {"gene": "HLA-A*31:01", "result": "negative"},
               {"gene": "CYP2C9", "diplotype": "*1/*1", "result": "normal metabolizer"}]
    items = pgx.actionable(results)
    assert [i["gene"] for i in items] == ["HLA-B*15:02 positive"]
    assert items[0]["severity"] == "block" and "carbamazepine" in items[0]["drugs"]
    text = pgx.alert_text(items)
    assert "Avoid: carbamazepine" in text and text.count("levetiracetam") == 1
    assert pgx.actionable([{"gene": "CYP2C19", "result": "normal metabolizer"}]) == []


def test_cohort_is_fixed_and_shows_the_gene_effect():
    assert cohort.cohort()[0] == cohort.cohort()[0] and len(cohort.cohort()) == cohort.SIZE
    pm = cohort.patients_like_mine(age=65, sex="M", results=[{"gene": "CYP2C19", "result": "poor metabolizer"}], complaint="NSTEMI")
    by = {o["drug"]: o for o in pm["options"]}
    assert pm["available"] and pm["n"] >= cohort.MIN_MATCHES
    assert by["clopidogrel"]["serious"] > by["ticagrelor"]["serious"]
    assert [t["step"] for t in pm["trace"]] == ["plan", "find_similar", "compare_outcomes", "caveats"]
    hla = cohort.patients_like_mine(age=34, sex="F", results=[{"gene": "HLA-B*15:02", "result": "positive"}],
                                    complaint="Trigeminal neuralgia")
    assert "HLA-B*15:02 positive" in hla["matched_on"]
    untested = cohort.patients_like_mine(age=34, sex="F", results=[], complaint="Trigeminal neuralgia")
    assert any("No HLA-B*15:02 result" in c for c in untested["caveats"])
    assert any(cohort.LABEL in c for c in untested["caveats"])  # always says the data is synthetic
    none = cohort.patients_like_mine(age=30, sex="M", results=[], complaint="Ear wax")
    assert none["available"] is False


def test_gene_groups():
    assert cohort.gene_group("CYP2C19", "intermediate metabolizer") == cohort.gene_group("CYP2C19", "poor metabolizer")
    assert cohort.gene_group("CYP2C19", "rapid metabolizer") == "normal"
    assert cohort.gene_group("CYP2D6", "ultrarapid metabolizer") == "ultrarapid"
    assert cohort.gene_group("HLA-B*15:02", None) is None


def _fake_db(p: Patient, enc: Encounter):
    return (lambda model, ident: p if model is Patient and ident == p.id else None), (lambda stmt: [enc])


def test_precision_card_combines_genes_risk_and_evidence():
    p = Patient(id=7, mrn="HEAL-PGX1", full_name="Sample", sex="F", date_of_birth=date(1992, 3, 18), weight_kg=58,
                egfr=45, allergies=["penicillin"], pgx=[{"gene": "HLA-B*15:02", "result": "positive"}])
    enc = Encounter(id=3, patient_id=7, status="waiting", department="ed", chief_complaint="Trigeminal neuralgia",
                    vitals={"rr": 16, "spo2": 98, "sbp": 120, "hr": 80, "temp": 36.8, "gcs": 15},
                    arrived_at=datetime.now(timezone.utc))
    get, sel = _fake_db(p, enc)
    c = precision.build(get, sel, 7, "Carbamazepine")
    opts = {o["drug"]: o for o in c["options"]}
    assert opts["carbamazepine"]["gene_verdict"] == "block" and opts["gabapentin"]["gene_verdict"] == "ok"
    assert c["drug"]["verdict"] == "block"
    assert {r["name"] for r in c["risk"]} >= {"Kidney function", "Early warning (NEWS2)", "Allergies"}
    assert c["lines"][0].startswith("Genes: HLA-B*15:02 positive. Avoid carbamazepine")
    assert any(line.startswith("Options without a gene problem: gabapentin, levetiracetam") for line in c["lines"])
    assert c["evidence"]["available"] and c["encounter_id"] == 3
    assert "precision.review" in REGISTRY and REGISTRY["precision.review"].tier == "T0"


def test_liaison_routes_precision_questions():
    def first(text):
        g = keyword_classify(text, FORMULARY).guesses[0]
        return g.intent, g.fields

    assert first("Is carbamazepine safe for her?") == ("precision", {"drug": "Carbamazepine"})
    assert first("patients like Lee Chee Keong on clopidogrel") == ("precision", {"drug": "Clopidogrel"})
    assert first("dose of paracetamol for bed 3")[0] == "medication"  # dose questions still go to the dose tool
    liaison = next(r for r in agent_rows() if r[0] == "liaison")
    assert "precision.review" in liaison[5]
    assert any(r[0] == "precision.review" for r in tool_rows())


# ---------------------------------------------------------------- fixes found testing on the live site

def test_dose_suggestions_run_the_gene_check():
    from app.dosing import compute_dose
    from app.doctor import check_line
    from app.models import FormularyDrug

    def drug(name, cls, fixed, ms, md):
        return FormularyDrug(name=name, drug_class=cls, route="PO", frequency="every 12 h", unit="mg", dose_per_kg=None,
                             fixed_dose=fixed, max_single_dose=ms, max_daily_dose=md, renal_egfr_threshold=None,
                             renal_factor=None, round_to=1, allergy_group=None)

    def pt(results):
        return Patient(full_name="Sample", sex="F", weight_kg=60, egfr=100, allergies=[], pgx=results)

    cbz = drug("Carbamazepine", "Anticonvulsant", 100, 400, 1200)
    blocked = compute_dose(cbz, pt([{"gene": "HLA-B*15:02", "result": "positive"}]))
    assert blocked.contraindicated and blocked.dose is None
    assert blocked.warnings[0].startswith("Genes: HLA-B*15:02 positive")
    assert compute_dose(cbz, pt([{"gene": "HLA-B*15:02", "result": "negative"},
                                 {"gene": "HLA-A*31:01", "result": "negative"}])).dose == 100
    clop = drug("Clopidogrel", "Antiplatelet", 75, 600, 600)
    warned = compute_dose(clop, pt([{"gene": "CYP2C19", "result": "poor metabolizer"}]))
    assert not warned.contraindicated and warned.dose == 75 and "ticagrelor" in warned.warnings[0]
    # the prescription check shows the gene message once, not once from the dose check and again from the gene check
    out = check_line(cbz, pt([{"gene": "HLA-B*15:02", "result": "positive"}]),
                     {"drug": "Carbamazepine", "dose": 100, "route": "PO", "frequency": "every 12 h"})
    assert out["verdict"] == "block" and sum(f.startswith("Genes: HLA-B*15:02") for f in out["flags"]) == 1


def test_liaison_reads_sample_mrns():
    from app.liaison.classifier import find_patient_ref
    from app.liaison.router import _match_patients

    assert find_patient_ref("Is carbamazepine safe for HEAL-PGX1?") == "HEAL-PGX1"
    assert find_patient_ref("summary for heal-1004 please") == "HEAL-1004"
    people = [Patient(id=1, mrn="HEAL-1004", full_name="Priya Subramaniam"),
              Patient(id=2, mrn="HEAL-PGX1", full_name="Nur Izzati binti Hassan")]

    class FakeDb:
        def scalars(self, stmt):
            return type("R", (), {"all": lambda self: people})()

    assert [p.mrn for p in _match_patients(FakeDb(), "Is carbamazepine safe for HEAL-PGX1?", "HEAL-PGX1")] == ["HEAL-PGX1"]
    assert [p.mrn for p in _match_patients(FakeDb(), "how is HEAL-1004", None)] == ["HEAL-1004"]


def test_safety_questions_never_become_dose_drafts(monkeypatch):
    from app.liaison import classifier

    def first(text):
        return keyword_classify(text, FORMULARY).guesses[0].intent

    assert first("Is carbamazepine safe for Nur Izzati?") == "precision"
    assert first("is codeine ok to give Kumaresan") == "precision"
    assert first("dose of carbamazepine for Nur Izzati") == "medication"
    assert first("is she safe to discharge") == "discharge"  # no medicine named: not a gene question

    class ModelSaysDose:  # the live model routed this to a dose suggestion; the rule must overrule it
        def complete_json(self, system, user, max_tokens=800):
            return {"intents": [{"intent": "medication", "text": "Is carbamazepine safe for Nur Izzati?",
                                 "confidence": 0.9, "patient_ref": "Nur Izzati", "fields": {"drug": "Carbamazepine"}}]}

    monkeypatch.setattr(classifier, "get_llm", lambda: ModelSaysDose())
    out = classifier.llm_classify("Is carbamazepine safe for Nur Izzati?", FORMULARY, "")
    assert out.guesses[0].intent == "precision" and out.guesses[0].fields == {"drug": "Carbamazepine"}
