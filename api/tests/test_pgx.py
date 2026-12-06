"""Precision Prescribing: reading gene results and the gene check. No database needed."""

from pathlib import Path

from app import pgx
from app.doctor import check_line
from app.liaison.attachments import extract
from app.models import FormularyDrug, Patient

FIX = Path(__file__).parent / "fixtures"


def read(name: str) -> list[dict]:
    return pgx.parse_report(extract(name, "application/pdf", (FIX / name).read_bytes()).text)


def test_sample_reports_are_read():
    assert [pgx.label(r) for r in read("genotype-nur-izzati.pdf")] == [
        "HLA-B*15:02 positive", "HLA-A*31:01 negative", "HLA-B*58:01 negative"]
    assert pgx.label(read("genotype-lee-chee-keong.pdf")[0]) == "CYP2C19 *2/*2 poor metabolizer"
    assert pgx.label(read("genotype-kumaresan.pdf")[0]) == "CYP2D6 *1/*2xN ultrarapid metabolizer"


def test_parse_wording_variants():
    r = pgx.parse_report("HLA-B 15:02: not detected\nCYP2C19 genotype *1/*2\nIntermediate metaboliser\nCYP2D6 *4A/*4A Poor Metabolizer")
    by = {x["gene"]: x for x in r}
    assert by["HLA-B*15:02"]["result"] == "negative"  # "not detected" is negative, not "detected"
    assert by["CYP2C19"]["result"] == "intermediate metabolizer"  # phenotype on the next line
    assert by["CYP2D6"] == {"gene": "CYP2D6", "result": "poor metabolizer", "diplotype": "*4A/*4A"}
    assert pgx.parse_report("no genes here") == []


def test_merge_replaces_same_gene_only():
    old = [{"gene": "CYP2C19", "result": "normal metabolizer"}, {"gene": "HLA-B*15:02", "result": "negative"}]
    new = [{"gene": "CYP2C19", "result": "poor metabolizer"}]
    merged = {r["gene"]: r["result"] for r in pgx.merge(old, new)}
    assert merged == {"CYP2C19": "poor metabolizer", "HLA-B*15:02": "negative"}


def test_rules():
    hla = [{"gene": "HLA-B*15:02", "result": "positive"}]
    f = pgx.check("Carbamazepine", hla)
    assert f[0].severity == "block" and f[0].rule_id == "CPIC-HLAB1502-CBZ"
    assert pgx.check("Carbamazepine", [{"gene": "HLA-B*15:02", "result": "negative"},
                                       {"gene": "HLA-A*31:01", "result": "negative"}]) == []
    assert pgx.check("Clopidogrel", [{"gene": "CYP2C19", "result": "poor metabolizer"}])[0].severity == "warn"
    assert pgx.check("Codeine", [{"gene": "CYP2D6", "result": "ultrarapid metabolizer"}])[0].severity == "block"
    assert pgx.check("Paracetamol PO", hla) == []  # no rule for this medicine
    gap = pgx.check("Carbamazepine", [])  # a rule exists but no result is on record: say so, don't block
    assert gap[0].severity == "info" and "HLA-B*15:02" in gap[0].message


def drug(name, cls, fixed, ms, md, freq="every 12 h"):
    return FormularyDrug(name=name, drug_class=cls, route="PO", frequency=freq, unit="mg", dose_per_kg=None,
                         fixed_dose=fixed, max_single_dose=ms, max_daily_dose=md, renal_egfr_threshold=None,
                         renal_factor=None, round_to=1, allergy_group=None)


def patient(pgx_results):
    return Patient(full_name="Sample", sex="F", weight_kg=60, egfr=100, allergies=[], pgx=pgx_results)


def test_prescription_check_blocks_and_warns():
    cbz = drug("Carbamazepine", "Anticonvulsant", 100, 400, 1200)
    line = {"drug": "Carbamazepine", "dose": 100, "route": "PO", "frequency": "every 12 h"}
    out = check_line(cbz, patient([{"gene": "HLA-B*15:02", "result": "positive"}]), line)
    assert out["verdict"] == "block" and out["flags"][0].startswith("Genes: HLA-B*15:02 positive")
    assert out["genes"][0]["rule_id"] == "CPIC-HLAB1502-CBZ"

    clop = drug("Clopidogrel", "Antiplatelet", 300, 300, 300, "once (loading)")
    out = check_line(clop, patient([{"gene": "CYP2C19", "diplotype": "*2/*2", "result": "poor metabolizer"}]),
                     {"drug": "Clopidogrel", "dose": 300, "route": "PO", "frequency": "once (loading)"})
    assert out["verdict"] == "warn" and "ticagrelor" in out["flags"][0]

    out = check_line(cbz, patient([]), line)  # no gene result: dose check as before, plus an info line
    assert out["verdict"] == "ok" and out["genes"][0]["severity"] == "info"

    out = check_line(None, patient([{"gene": "CYP2D6", "result": "ultrarapid metabolizer"}]),
                     {"drug": "Codeine 30mg", "dose": 30})  # not in the formulary still gets the gene check
    assert out["verdict"] == "block"
