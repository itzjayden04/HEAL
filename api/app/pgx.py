"""Pharmacogenomics (PGx): read gene results from a lab report and check a medicine against them.

Deterministic, like app/dosing.py: the same gene result and the same medicine always give the same answer.
The rules below are short summaries of CPIC guidelines (cpicpgx.org, CC0). They decide; a language model
never does. A finding is advice for the prescriber and pharmacist, who make the decision.

    parse_report(text)          -> gene results found in a report's text
    merge(existing, new)        -> the patient's results with new ones replacing the same gene or allele
    check(drug_name, results)   -> findings for one medicine, most serious first

Summaries are simplified for the demo and are NOT for clinical use. Always read the full CPIC guideline.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

SOURCE_NOTE = "CPIC guideline summary (cpicpgx.org). Simplified for the demo, not for clinical use."

# Genes read as a phenotype (metaboliser status or transporter function), and HLA alleles read as positive/negative.
PHENOTYPE_GENES = ("CYP2C19", "CYP2D6", "CYP2C9", "SLCO1B1", "DPYD", "TPMT", "NUDT15")
HLA_ALLELES = ("HLA-B*15:02", "HLA-B*58:01", "HLA-A*31:01")

SEVERITY_ORDER = {"block": 0, "warn": 1, "info": 2}


@dataclass(frozen=True)
class Rule:
    id: str
    gene: str              # "CYP2C19", or an HLA allele such as "HLA-B*15:02"
    results: tuple         # phenotypes ("poor metabolizer", ...) or ("positive",) for HLA
    drugs: tuple           # lower-case names matched inside the prescribed medicine's name
    severity: str          # block: avoid, life-threatening risk. warn: change or avoid if possible.
    advice: str
    alternatives: tuple = ()
    guideline: str = ""


RULES: tuple[Rule, ...] = (
    Rule("CPIC-HLAB1502-CBZ", "HLA-B*15:02", ("positive",), ("carbamazepine",), "block",
         "Do not start carbamazepine: high risk of Stevens-Johnson syndrome / toxic epidermal necrolysis. "
         "Oxcarbazepine and phenytoin carry the same gene risk.",
         ("levetiracetam (seizures)", "gabapentin or pregabalin (nerve pain)"),
         "CPIC guideline for HLA genotype and carbamazepine/oxcarbazepine"),
    Rule("CPIC-HLAB1502-OXC", "HLA-B*15:02", ("positive",), ("oxcarbazepine",), "block",
         "Do not start oxcarbazepine: high risk of SJS/TEN.", ("levetiracetam (seizures)",),
         "CPIC guideline for HLA genotype and carbamazepine/oxcarbazepine"),
    Rule("CPIC-HLAB1502-PHT", "HLA-B*15:02", ("positive",), ("phenytoin", "fosphenytoin"), "block",
         "Do not start phenytoin or fosphenytoin: high risk of SJS/TEN.", ("levetiracetam",),
         "CPIC guideline for CYP2C9 and HLA-B genotypes and phenytoin"),
    Rule("CPIC-HLAA3101-CBZ", "HLA-A*31:01", ("positive",), ("carbamazepine",), "warn",
         "Raised risk of severe skin reactions with carbamazepine. If another medicine will do, use it.",
         ("levetiracetam (seizures)", "gabapentin or pregabalin (nerve pain)"),
         "CPIC guideline for HLA genotype and carbamazepine/oxcarbazepine"),
    Rule("CPIC-HLAB5801-ALLO", "HLA-B*58:01", ("positive",), ("allopurinol",), "block",
         "Do not use allopurinol: high risk of severe skin reactions.", ("febuxostat",),
         "CPIC guideline for HLA-B genotype and allopurinol"),
    Rule("CPIC-CYP2C19-CLOP-PM", "CYP2C19", ("poor metabolizer",), ("clopidogrel",), "warn",
         "Clopidogrel is barely activated in poor metabolisers, so the stent is less protected. Avoid clopidogrel.",
         ("ticagrelor", "prasugrel"), "CPIC guideline for CYP2C19 and clopidogrel"),
    Rule("CPIC-CYP2C19-CLOP-IM", "CYP2C19", ("intermediate metabolizer",), ("clopidogrel",), "warn",
         "Clopidogrel works less well in intermediate metabolisers. Avoid the standard dose if possible.",
         ("ticagrelor", "prasugrel"), "CPIC guideline for CYP2C19 and clopidogrel"),
    Rule("CPIC-CYP2D6-COD-UM", "CYP2D6", ("ultrarapid metabolizer",), ("codeine",), "block",
         "Do not use codeine: it turns into morphine too fast, with a risk of life-threatening toxicity.",
         ("a non-opioid, or morphine at a normal dose (not tramadol)",), "CPIC guideline for CYP2D6 and opioids"),
    Rule("CPIC-CYP2D6-COD-PM", "CYP2D6", ("poor metabolizer",), ("codeine",), "warn",
         "Codeine will give little or no pain relief in a poor metaboliser. Avoid it.",
         ("a non-opioid, or morphine at a normal dose (not tramadol)",), "CPIC guideline for CYP2D6 and opioids"),
    Rule("CPIC-CYP2D6-TRAM-UM", "CYP2D6", ("ultrarapid metabolizer",), ("tramadol",), "block",
         "Do not use tramadol: risk of life-threatening toxicity in ultrarapid metabolisers.",
         ("a non-opioid, or morphine at a normal dose",), "CPIC guideline for CYP2D6 and opioids"),
    Rule("CPIC-CYP2D6-TRAM-PM", "CYP2D6", ("poor metabolizer",), ("tramadol",), "warn",
         "Tramadol will give little pain relief in a poor metaboliser. Avoid it.",
         ("a non-opioid, or morphine at a normal dose",), "CPIC guideline for CYP2D6 and opioids"),
    Rule("CPIC-SLCO1B1-SIMV", "SLCO1B1", ("poor function", "decreased function"), ("simvastatin",), "warn",
         "Raised risk of statin muscle damage. Use another statin, or at most 20 mg simvastatin for decreased function.",
         ("atorvastatin", "rosuvastatin"), "CPIC guideline for SLCO1B1, ABCG2 and CYP2C9 and statins"),
    Rule("CPIC-DPYD-FP-PM", "DPYD", ("poor metabolizer",), ("fluorouracil", "capecitabine"), "block",
         "Avoid fluoropyrimidines: risk of severe, possibly fatal toxicity.", (),
         "CPIC guideline for DPYD and fluoropyrimidines"),
    Rule("CPIC-DPYD-FP-IM", "DPYD", ("intermediate metabolizer",), ("fluorouracil", "capecitabine"), "warn",
         "Start at a reduced dose (about half) and adjust to toxicity.", (),
         "CPIC guideline for DPYD and fluoropyrimidines"),
)

# Brand and combination names, mapped to the generic name the rules above use, so a gene rule is not missed
# because the prescriber typed the name on the box. Only names we are sure of; a PHARMACIST MUST REVIEW THIS
# TABLE and add the brands their hospital stocks. Matched inside the typed name, lower case.
SYNONYMS = {
    "tegretol": "carbamazepine",
    "trileptal": "oxcarbazepine",
    "dilantin": "phenytoin",
    "epanutin": "phenytoin",
    "zyloric": "allopurinol",
    "plavix": "clopidogrel",
    "zocor": "simvastatin",
    "xeloda": "capecitabine",
    "co-codamol": "codeine",
    "cocodamol": "codeine",
    "panadeine": "codeine",
    "ultracet": "tramadol",
    "5-fu": "fluorouracil",
}

# Medicines with a rule whose gene has no result on record: say so, so the gap is visible.
TEST_FIRST = {
    "carbamazepine": "The FDA label advises testing HLA-B*15:02 before starting carbamazepine in people of Asian ancestry. "
                     "Over 15% of people in Malaysia are reported positive.",
}


# ---------------------------------------------------------------- reading a report

_NEG = re.compile(r"\b(not\s+detected|negative|absent|non[-\s]?carrier|not\s+present)\b", re.I)
_POS = re.compile(r"\b(positive|detected|present|carrier)\b", re.I)
_ALLELE = r"\*\d+[A-WYZ]?(?:x(?:N|\d+))?"  # *2, *4A, *2xN, *1x2 (letter suffix never x, so a duplication isn't eaten)
_DIPLO = re.compile(rf"{_ALLELE}\s*/\s*{_ALLELE}", re.I)
_PHENO = re.compile(r"\b(ultra[-\s]?rapid|rapid|normal|intermediate|poor)\s+metaboli[sz]er\b"
                    r"|\b(increased|normal|decreased|poor)\s+function\b", re.I)


def _phenotype(text: str) -> str | None:
    m = _PHENO.search(text)
    if not m:
        return None
    if m.group(1):
        return re.sub(r"[-\s]", "", m.group(1).lower()) + " metabolizer"
    return f"{m.group(2).lower()} function"


def parse_report(text: str) -> list[dict]:
    """Gene results found in a lab report's text. Each line is read on its own, so one result per line works best.

    HLA:   'HLA-B*15:02  POSITIVE'                      -> {"gene": "HLA-B*15:02", "result": "positive"}
    Other: 'CYP2C19  *2/*2  Poor Metabolizer'           -> {"gene": "CYP2C19", "diplotype": "*2/*2", "result": "poor metabolizer"}
    """
    found: dict[str, dict] = {}
    lines = [ln.strip() for ln in (text or "").splitlines()]
    for i, line in enumerate(lines):
        if not line:
            continue
        nxt = lines[i + 1] if i + 1 < len(lines) else ""
        for m in re.finditer(r"HLA[-\s]?([ABC])\s*\*?\s*(\d{2})\s*:\s*(\d{2})", line, re.I):
            allele = f"HLA-{m.group(1).upper()}*{m.group(2)}:{m.group(3)}"
            rest = line[m.end():] or nxt
            if _NEG.search(rest):
                found[allele] = {"gene": allele, "result": "negative"}
            elif _POS.search(rest):
                found[allele] = {"gene": allele, "result": "positive"}
        for gene in PHENOTYPE_GENES:
            if not re.search(rf"\b{gene}\b", line, re.I):
                continue
            pheno = _phenotype(line) or (_phenotype(nxt) if not any(re.search(rf"\b{g}\b", nxt, re.I) for g in PHENOTYPE_GENES) else None)
            if not pheno:
                continue
            item = {"gene": gene, "result": pheno}
            d = _DIPLO.search(line)
            if d:
                item["diplotype"] = re.sub(r"\s+", "", d.group(0))
            found[gene] = item
    return list(found.values())


def gene_key(value) -> str:
    """One spelling for a gene: ' hla-b*15:02 ' and 'HLA-B *15:02' both read as HLA-B*15:02."""
    return re.sub(r"\s+", "", str(value or "")).upper()


def _result_key(value) -> str:
    """One spelling for a result: 'Poor Metaboliser' and 'Ultra-rapid metabolizer' read the way the rules are written.

    A hyphen between words is read as a space, so 'decreased-function' still reads as two words. 'ultra rapid' is
    the one phenotype the rules spell as a single word, as parse_report already writes it.
    """
    s = " ".join(str(value or "").replace("-", " ").split()).lower().replace("metaboliser", "metabolizer")
    return re.sub(r"\bultra rapid\b", "ultrarapid", s)


def merge(existing: list[dict] | None, new: list[dict]) -> list[dict]:
    """New results replace older ones for the same gene or allele; everything else is kept."""
    keep = {gene_key(r.get("gene")): r for r in (existing or []) if r.get("gene")}
    for r in new:
        keep[gene_key(r["gene"])] = r
    return sorted(keep.values(), key=lambda r: gene_key(r["gene"]))


def label(r: dict) -> str:
    """'HLA-B*15:02 positive' or 'CYP2C19 *2/*2 poor metabolizer'."""
    return " ".join(x for x in (r.get("gene"), r.get("diplotype"), r.get("result")) if x)


# ---------------------------------------------------------------- checking a medicine

@dataclass
class Finding:
    rule_id: str
    gene: str
    result: str
    severity: str
    message: str
    alternatives: list[str] = field(default_factory=list)
    guideline: str = ""

    def as_dict(self) -> dict:
        return {"rule_id": self.rule_id, "gene": self.gene, "result": self.result, "severity": self.severity,
                "message": self.message, "alternatives": self.alternatives, "guideline": self.guideline,
                "source": SOURCE_NOTE}


def _expand(drug_name: str) -> str:
    """The typed name plus the generic name of any brand or combination in it, all lower case."""
    name = (drug_name or "").lower()
    return " ".join([name] + [generic for brand, generic in SYNONYMS.items() if brand in name])


def rules_for(drug_name: str) -> list[Rule]:
    name = _expand(drug_name)
    return [r for r in RULES if any(d in name for d in r.drugs)]


def genes_for(drug_name: str) -> list[str]:
    """Genes with a rule for this medicine, e.g. ['HLA-A*31:01', 'HLA-B*15:02']. Empty when there is no rule."""
    return sorted({rule.gene for rule in rules_for(drug_name)})


def check(drug_name: str, results: list[dict] | None) -> list[Finding]:
    """Findings for one medicine against the patient's gene results, most serious first.

    A gene with a rule for this medicine and no result on record is always reported, even when another gene
    already has a finding: an untested gene is a gap, not a pass.
    """
    by_gene = {gene_key(r.get("gene")): r for r in (results or []) if r.get("gene")}
    out: list[Finding] = []
    for rule in rules_for(drug_name):
        r = by_gene.get(gene_key(rule.gene))
        if r and _result_key(r.get("result")) in rule.results:
            alt = f" Consider: {', '.join(rule.alternatives)}." if rule.alternatives else ""
            out.append(Finding(rule.id, rule.gene, label(r), rule.severity,
                               f"Genes: {label(r)}. {rule.advice}{alt} ({rule.guideline})",
                               list(rule.alternatives), rule.guideline))
    missing = sorted({rule.gene for rule in rules_for(drug_name) if gene_key(rule.gene) not in by_gene})
    if missing:
        name = _expand(drug_name)
        extra = next((t for d, t in TEST_FIRST.items() if d in name), "")
        out.append(Finding("PGX-NO-RESULT", ", ".join(missing), "not checked yet", "info",
                           f"Genes not checked yet: no {', '.join(missing)} result on record for this patient. "
                           f"{extra}".strip()))
    return sorted(out, key=lambda f: SEVERITY_ORDER[f.severity])


# ---------------------------------------------------------------- what a result means for prescribing

def actionable(results: list[dict] | None) -> list[dict]:
    """Each result that changes prescribing, with the medicines it affects. Most serious first.

    {"gene": "HLA-B*15:02 positive", "severity": "block", "drugs": ["carbamazepine", ...], "alternatives": [...]}
    """
    out: list[dict] = []
    for r in results or []:
        hits = [rule for rule in RULES
                if gene_key(rule.gene) == gene_key(r.get("gene")) and _result_key(r.get("result")) in rule.results]
        if not hits:
            continue
        worst = min(hits, key=lambda x: SEVERITY_ORDER[x.severity]).severity
        drugs = list(dict.fromkeys(d for rule in hits for d in rule.drugs))
        alts: list[str] = []
        for a in (a for rule in hits for a in rule.alternatives):
            if not any(a.split()[0] == b.split()[0] for b in alts):  # "levetiracetam" once, not once per rule
                alts.append(a)
        out.append({"gene": label(r), "severity": worst, "drugs": drugs, "alternatives": alts,
                    "rules": [rule.id for rule in hits]})
    return sorted(out, key=lambda x: SEVERITY_ORDER[x["severity"]])


def alert_text(items: list[dict]) -> str:
    """Plain text for the pharmacy inbox: one line per gene result, then where it came from."""
    lines = []
    for it in items:
        verb = "Avoid" if it["severity"] == "block" else "Use with care or switch"
        alt = f" Alternatives: {', '.join(it['alternatives'])}." if it["alternatives"] else ""
        lines.append(f"- {it['gene']}: {verb}: {', '.join(it['drugs'])}.{alt}")
    lines.append("")
    lines.append("HEAL will block or flag these medicines when a doctor prescribes them for this patient. "
                 "Please add the result to the medication profile. " + SOURCE_NOTE)
    return "\n".join(lines)
