"""Patients like mine: how did similar patients do on each medicine option?

An evidence agent with a fixed plan and three bounded steps:

    plan(...)              which condition and which medicines to compare. A language model may choose, but only
                           from the lists below; anything else is thrown away and the keyword rules decide.
    find_similar(...)      patients in the cohort with the same condition, the same result for the gene that
                           matters, and a similar age and sex. Widens step by step until there are enough.
    compare_outcomes(...)  for each medicine: how many did well, did not respond, or had a serious reaction.
    caveats(...)           what the numbers can't tell you.

THE COHORT IS SYNTHETIC SAMPLE DATA, generated with a fixed seed so every run gives the same numbers. Rates are
illustrative, loosely shaped by published studies (named in EVENT_BASIS); they are not real patients and not
for clinical use. In a hospital this module would read the hospital's own de-identified records instead
(the real-world-evidence idea from the University of Melbourne talk).
"""

from __future__ import annotations

import math
import random
import re
from collections import Counter
from dataclasses import dataclass

from app import pgx

LABEL = "Synthetic sample cohort (generated for the demo, not real patients)"
SEED = 2026
SIZE = 30000
MIN_MATCHES = 120


@dataclass(frozen=True)
class Condition:
    key: str
    label: str
    gene: str                  # the gene result that decides between the options
    options: tuple[str, ...]   # medicines compared, the usual first choice first
    words: tuple[str, ...]     # complaint words that point to this condition
    age: tuple[int, int]


CONDITIONS: dict[str, Condition] = {c.key: c for c in [
    Condition("neuropathic", "Trigeminal neuralgia or epilepsy", "HLA-B*15:02",
              ("carbamazepine", "gabapentin", "levetiracetam"),
              ("neuralgia", "seizure", "epilep", "fit", "nerve pain", "neuropath"), (18, 80)),
    Condition("acs", "Acute coronary syndrome (stent)", "CYP2C19", ("clopidogrel", "ticagrelor"),
              ("nstemi", "stemi", "acs", "acute coronary", "myocardial", "heart attack", "stent", "chest pain", "angina"), (40, 85)),
    Condition("acute_pain", "Acute pain (after surgery or injury)", "CYP2D6",
              ("codeine", "tramadol", "paracetamol + nsaid", "morphine"),
              ("pain", "appendic", "fracture", "post-op", "postop", "laparotomy", "injury", "sprain"), (16, 85)),
    Condition("lipids", "High cholesterol", "SLCO1B1", ("simvastatin", "atorvastatin"),
              ("cholesterol", "lipid", "statin", "hyperlipid"), (35, 85)),
    Condition("gout", "Gout", "HLA-B*58:01", ("allopurinol", "febuxostat"), ("gout", "urate", "uric"), (30, 85)),
]}

# Where the illustrative rates come from. Named so a judge or clinician can check the shape, not the numbers.
EVENT_BASIS = {
    "neuropathic": "HLA-B*15:02 and carbamazepine SJS/TEN (Chung 2004; Chen 2011 NEJM)",
    "acs": "CYP2C19 loss-of-function and clopidogrel outcomes (Mega 2010 JAMA; PLATO 2009)",
    "acute_pain": "CYP2D6 phenotype and codeine/tramadol (CPIC opioid guideline 2021)",
    "lipids": "SLCO1B1 and simvastatin myopathy (SEARCH 2008 NEJM)",
    "gout": "HLA-B*58:01 and allopurinol SCAR (Hung 2005 PNAS)",
}

ANCESTRY = (("Malay", 0.50), ("Chinese", 0.23), ("Indian", 0.07), ("Other", 0.20))

# Illustrative result frequencies by ancestry: positive rate for HLA, phenotype weights for the rest.
HLA_FREQ = {"HLA-B*15:02": {"Malay": 0.15, "Chinese": 0.12, "Indian": 0.04, "Other": 0.03},
            "HLA-B*58:01": {"Malay": 0.10, "Chinese": 0.12, "Indian": 0.05, "Other": 0.03}}
PHENO_FREQ = {
    "CYP2C19": {"Malay": (0.12, 0.42, 0.40, 0.06), "Chinese": (0.14, 0.45, 0.38, 0.03),
                "Indian": (0.10, 0.40, 0.40, 0.10), "Other": (0.04, 0.26, 0.40, 0.30)},
    "CYP2D6": {"Malay": (0.01, 0.40, 0.56, 0.03), "Chinese": (0.01, 0.45, 0.52, 0.02),
               "Indian": (0.03, 0.15, 0.77, 0.05), "Other": (0.06, 0.12, 0.78, 0.04)},
    "SLCO1B1": {"Malay": (0.01, 0.20, 0.79, 0.0), "Chinese": (0.02, 0.24, 0.74, 0.0),
                "Indian": (0.02, 0.22, 0.76, 0.0), "Other": (0.02, 0.25, 0.73, 0.0)},
}
PHENO_NAMES = {
    "CYP2C19": ("poor metabolizer", "intermediate metabolizer", "normal metabolizer", "rapid metabolizer"),
    "CYP2D6": ("poor metabolizer", "intermediate metabolizer", "normal metabolizer", "ultrarapid metabolizer"),
    "SLCO1B1": ("poor function", "decreased function", "normal function", "increased function"),
}


def _outcome_rates(drug: str, gene_result: str) -> tuple[float, float, str]:
    """(serious reaction rate, no-response rate, the reaction's name) for one medicine and gene result."""
    g = gene_result
    if drug == "carbamazepine":
        return (0.06 if g == "positive" else 0.002), 0.30, "SJS/TEN (severe skin reaction)"
    if drug == "gabapentin":
        return 0.01, 0.40, "severe dizziness or falls"
    if drug == "levetiracetam":
        return 0.01, 0.35, "mood change needing a switch"
    if drug == "clopidogrel":
        return {"poor metabolizer": 0.12, "intermediate metabolizer": 0.09}.get(g, 0.06), 0.0, "stent thrombosis, MI or stroke within a year"
    if drug == "ticagrelor":
        return 0.055, 0.0, "stent thrombosis, MI or stroke within a year"
    if drug == "codeine":
        return ({"ultrarapid metabolizer": 0.15}.get(g, 0.01), {"poor metabolizer": 0.65}.get(g, 0.25),
                "opioid toxicity (drowsiness, slow breathing)")
    if drug == "tramadol":
        return ({"ultrarapid metabolizer": 0.10}.get(g, 0.01), {"poor metabolizer": 0.55}.get(g, 0.25),
                "opioid toxicity (drowsiness, slow breathing)")
    if drug == "paracetamol + nsaid":
        return 0.01, 0.35, "GI bleed or kidney injury"
    if drug == "morphine":
        return 0.04, 0.15, "opioid toxicity (drowsiness, slow breathing)"
    if drug == "simvastatin":
        return {"poor function": 0.15, "decreased function": 0.05}.get(g, 0.01), 0.20, "statin myopathy"
    if drug == "atorvastatin":
        return {"poor function": 0.03}.get(g, 0.01), 0.15, "statin myopathy"
    if drug == "allopurinol":
        return (0.05 if g == "positive" else 0.001), 0.25, "SCAR (severe skin reaction)"
    if drug == "febuxostat":
        return 0.01, 0.20, "cardiovascular event"
    return 0.02, 0.3, "serious reaction"


def _pick(rng: random.Random, pairs) -> str:
    x, acc = rng.random(), 0.0
    for name, w in pairs:
        acc += w
        if x < acc:
            return name
    return pairs[-1][0]


def _gene_result(rng: random.Random, gene: str, ancestry: str) -> str:
    if gene in HLA_FREQ:
        return "positive" if rng.random() < HLA_FREQ[gene][ancestry] else "negative"
    return _pick(rng, list(zip(PHENO_NAMES[gene], PHENO_FREQ[gene][ancestry])))


_COHORT: list[dict] | None = None


def cohort() -> list[dict]:
    """The synthetic cohort, built once per process. Same seed, same patients, every time."""
    global _COHORT
    if _COHORT is None:
        rng = random.Random(SEED)
        rows = []
        for i in range(SIZE):
            c = list(CONDITIONS.values())[i % len(CONDITIONS)]
            anc = _pick(rng, ANCESTRY)
            g = _gene_result(rng, c.gene, anc)
            drug = rng.choice(c.options)
            harm, nores, event = _outcome_rates(drug, g)
            x = rng.random()
            outcome = "serious reaction" if x < harm else "no response" if x < harm + nores else "did well"
            rows.append({"id": f"S{i + 1:04d}", "condition": c.key, "age": rng.randint(*c.age), "sex": rng.choice("MF"),
                         "ancestry": anc, "gene": c.gene, "result": g, "drug": drug, "outcome": outcome,
                         "event": event if outcome == "serious reaction" else None})
        _COHORT = rows
    return _COHORT


# ---------------------------------------------------------------- the three steps

def condition_for(text: str | None, drug: str | None = None) -> Condition | None:
    """Which condition a complaint or a medicine points to, by keyword."""
    d = (drug or "").lower()
    for c in CONDITIONS.values():
        if d and any(o.split()[0] in d for o in c.options):
            return c
    t = (text or "").lower()
    for c in CONDITIONS.values():
        if any(re.search(rf"(?<![a-z]){re.escape(w)}", t) for w in c.words):
            return c
    return None


def gene_group(gene: str, result: str | None) -> str | None:
    """Results that behave the same for the decision count as one group (a poor and an intermediate
    CYP2C19 metaboliser both make clopidogrel weaker; a rapid and a normal one don't)."""
    r = (result or "").lower()
    if not r:
        return None
    if gene.startswith("HLA"):
        return r
    if gene == "SLCO1B1":
        return "reduced" if r in ("poor function", "decreased function") else "normal"
    if gene == "CYP2C19":
        return "reduced" if r in ("poor metabolizer", "intermediate metabolizer") else "normal"
    if gene == "CYP2D6":
        return {"ultrarapid metabolizer": "ultrarapid", "poor metabolizer": "poor"}.get(r, "normal")
    return r


def find_similar(condition: Condition, age: int | None, sex: str | None, gene_result: str | None) -> tuple[list[dict], list[str]]:
    """Matches for the profile, and how they were matched. Starts strict and widens until there are enough."""
    pool = [r for r in cohort() if r["condition"] == condition.key]
    want = gene_group(condition.gene, gene_result)
    if want:
        pool = [r for r in pool if gene_group(condition.gene, r["result"]) == want]
    base = [f"{condition.label}"] + ([f"{condition.gene} {gene_result}"] if want else [])
    steps = []
    if age is not None and sex:
        steps.append((lambda r: abs(r["age"] - age) <= 10 and r["sex"] == sex, [f"age {age - 10}–{age + 10}", "same sex"]))
    if age is not None:
        steps.append((lambda r: abs(r["age"] - age) <= 10, [f"age {age - 10}–{age + 10}"]))
        steps.append((lambda r: abs(r["age"] - age) <= 20, [f"age {age - 20}–{age + 20}"]))
    for keep, how in steps:
        m = [r for r in pool if keep(r)]
        if len(m) >= MIN_MATCHES:
            return m, base + how
    return pool, base


def _wilson(k: int, n: int) -> tuple[float, float]:
    if n == 0:
        return 0.0, 0.0
    z, p = 1.96, k / n
    d = 1 + z * z / n
    c = p + z * z / (2 * n)
    s = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return max(0.0, (c - s) / d), min(1.0, (c + s) / d)


def compare_outcomes(matches: list[dict], options: tuple[str, ...]) -> list[dict]:
    """For each medicine: n, and the share who did well, did not respond, or had a serious reaction (with a 95% CI)."""
    out = []
    for drug in options:
        rows = [r for r in matches if r["drug"] == drug]
        n = len(rows)
        c = Counter(r["outcome"] for r in rows)
        harm = c["serious reaction"]
        lo, hi = _wilson(harm, n)
        out.append({"drug": drug, "n": n,
                    "did_well": round(100 * c["did well"] / n) if n else None,
                    "no_response": round(100 * c["no response"] / n) if n else None,
                    "serious": round(100 * harm / n, 1) if n else None,
                    "serious_ci": [round(100 * lo, 1), round(100 * hi, 1)],
                    "events": sorted({r["event"] for r in rows if r["event"]})})
    return out


def caveats(condition: Condition, gene_result: str | None, compared: list[dict], how: list[str]) -> list[str]:
    out = [f"{LABEL}. The numbers show the method, not real outcomes."]
    if not gene_result:
        out.append(f"No {condition.gene} result on record, so the comparison mixes carriers and non-carriers. "
                   f"Test {condition.gene} to narrow it.")
    small = [c["drug"] for c in compared if c["n"] < 15]
    if small:
        out.append(f"Few matches for {', '.join(small)}: treat those rates as rough.")
    if len(how) <= 2:
        out.append("Age and sex were relaxed to find enough matches.")
    out.append("Observational: patients were not randomised, so other differences can explain some of the gap.")
    return out


# ---------------------------------------------------------------- the agent

def plan(question: str | None, complaint: str | None, drug: str | None) -> tuple[Condition | None, str]:
    """Which condition to look at. The model may pick, but only a key from CONDITIONS; otherwise keywords decide."""
    keyword = condition_for(complaint, drug) or condition_for(question)
    try:
        from app.llm import get_llm

        menu = "\n".join(f"- {c.key}: {c.label} (compares {', '.join(c.options)})" for c in CONDITIONS.values())
        raw = get_llm().complete_json(
            "You pick which condition a clinician's question is about. Reply JSON only: {\"condition\": \"<key or null>\"}. "
            "Choose only from this list:\n" + menu,
            f"Question: {question or '(none)'}\nPresenting complaint: {complaint or '(none)'}\nMedicine named: {drug or '(none)'}",
            max_tokens=60)
    except Exception:  # no model, or the call failed: the rules decide
        raw = None
    key = raw.get("condition") if isinstance(raw, dict) else None
    if key in CONDITIONS and (keyword is None or drug is None):
        return CONDITIONS[key], "language model (picked from a fixed list)"
    return keyword, "keyword rules"


def patients_like_mine(*, age: int | None, sex: str | None, results: list[dict] | None, complaint: str | None,
                       drug: str | None = None, question: str | None = None) -> dict:
    """The whole evidence run, with a trace of each step so the reasoning can be checked."""
    cond, planner = plan(question, complaint, drug)
    trace = [{"step": "plan", "by": planner, "result": cond.label if cond else "no matching condition"}]
    if cond is None:
        return {"available": False, "label": LABEL, "trace": trace,
                "summary": "No comparison for this complaint yet. The cohort covers: "
                           + ", ".join(c.label.lower() for c in CONDITIONS.values()) + "."}
    by_gene = {r.get("gene"): r for r in (results or [])}
    gene_result = (by_gene.get(cond.gene) or {}).get("result")
    matches, how = find_similar(cond, age, sex, gene_result)
    trace.append({"step": "find_similar", "result": f"{len(matches)} matches on {', '.join(how)}"})
    compared = compare_outcomes(matches, cond.options)
    trace.append({"step": "compare_outcomes", "result": f"{len(compared)} options compared"})
    notes = caveats(cond, gene_result, compared, how)
    trace.append({"step": "caveats", "result": f"{len(notes)} caveats"})
    usable = [c for c in compared if c["n"]]
    best = min(usable, key=lambda c: (c["serious"], -(c["did_well"] or 0))) if usable else None
    worst = max(usable, key=lambda c: c["serious"]) if usable else None
    summary = f"{len(matches)} similar patients ({', '.join(how)})."
    if best and worst and worst["drug"] != best["drug"] and worst["serious"] >= 1.5 * max(best["serious"], 0.5):
        summary += (f" Serious events: {worst['drug']} {worst['serious']:g}% vs {best['drug']} {best['serious']:g}%.")
    return {"available": True, "label": LABEL, "condition": cond.label, "gene": cond.gene, "gene_result": gene_result,
            "matched_on": how, "n": len(matches), "options": compared, "caveats": notes, "basis": EVENT_BASIS[cond.key],
            "trace": trace, "summary": summary}


def gene_checks(condition_options: tuple[str, ...], results: list[dict] | None) -> dict[str, str]:
    """The gene check verdict for each option: block, warn, info (no result on record) or ok."""
    out = {}
    for d in condition_options:
        f = pgx.check(d, results)
        out[d] = f[0].severity if f else "ok"
    return out
