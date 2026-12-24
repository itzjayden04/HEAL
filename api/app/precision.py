"""Precision prescribing review: one card that brings three agents' answers together for one patient.

    genes     app/pgx.py      which medicines the patient's gene results rule out or flag (CPIC rules)
    risk      app/calc.py     kidney function, early warning score and the scores worth running next
    evidence  app/cohort.py   how similar patients did on each option (synthetic sample cohort)

Read only (T0). It never chooses the medicine: it lays out the options with the reasons, and the prescriber
decides. Prescription: compare my plan still enforces the gene check when the order is written.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import select

from app import cohort, dosing, pgx
from app.autonomy import tool
from app.models import Encounter, FormularyDrug, Patient, Tier

ADVISORY = "Decision support only. The prescriber decides; the pharmacist verifies."

# Scores worth running next for a condition, with the tool that runs them.
NEXT_CALCS = {
    "acs": [("assist.hasbled", "Bleeding risk on antiplatelets (HAS-BLED)"),
            ("assist.renal_hepatic", "Kidney and liver function for dosing")],
    "neuropathic": [("assist.renal_hepatic", "Kidney function for gabapentin dosing")],
    "acute_pain": [("assist.renal_hepatic", "Kidney function before an NSAID")],
    "lipids": [("assist.renal_hepatic", "Kidney and liver function for dosing")],
    "gout": [("assist.renal_hepatic", "Kidney function for allopurinol dosing")],
}


def age_years(dob: date | None, today: date | None = None) -> int | None:
    """Age in whole years, counted by the birthday. Shared, so no screen says 81 to an 80 year old."""
    if not dob:
        return None
    t = today or date.today()
    return t.year - dob.year - ((t.month, t.day) < (dob.month, dob.day))


def _age(p: Patient) -> int | None:
    return age_years(p.date_of_birth)


# Loudest first. One option's verdict is the loudest thing any of the three checks found for it.
VERDICT_RANK = ("block", "warn", "info", "ok")
# What the allergy and kidney rules mean for an option that is only being compared, not yet prescribed.
# A gap ("not checked") is left to the risk list, which names it once for the patient instead of on every row.
ALLERGY_VERDICT = {"blocked": "block", "caution": "warn"}
KIDNEY_VERDICT = {"blocked": "block", "lowered": "warn"}
VERDICT_LABEL = {("block", "genes"): "Avoid: gene", ("block", "allergy"): "Avoid: allergy",
                 ("block", "kidneys"): "Avoid: kidneys", ("warn", "genes"): "Gene caution",
                 ("warn", "allergy"): "Allergy caution", ("warn", "kidneys"): "Lower the dose",
                 ("info", "genes"): "Genes not checked yet", ("ok", None): "Nothing to flag"}
# Only the gene check cleared it: an allergy or kidney check had nothing to read, so the wider words are not earned.
GENES_ONLY = "No gene problem"


def _formulary_for(option: str, drugs: list[FormularyDrug]) -> list[FormularyDrug]:
    """The formulary rows an option stands for, so the allergy and kidney rules can be read off the formulary.

    An option can be a combination ("paracetamol + nsaid") or a class rather than one product, so every part is
    resolved on its own and all its rows count. A part with no row still gets checked by name, because the
    allergy table reads names too: an option this app cannot price must not come back as nothing to flag.
    """
    out: list[FormularyDrug] = []
    for part in (x.strip().lower() for x in option.split("+")):
        hits = [d for d in drugs if (d.name or "").lower().startswith(part)
                or (d.drug_class or "").lower() == part or (d.allergy_group or "").lower() == part]
        out += hits or [FormularyDrug(name=part, drug_class=part, allergy_group=None)]
    return out


def _option_verdict(option: str, gene_verdict: str, drugs: list[FormularyDrug], p: Patient) -> tuple[str, str | None, list[str], bool]:
    """(verdict, which check decided it, the reasons, was anything left unchecked) for one option.

    The gene check alone used to decide this, so a medicine the patient is allergic to could lead the card.
    """
    worst, by = gene_verdict, ("genes" if gene_verdict != "ok" else None)
    why: dict[str, tuple[int, str]] = {}  # the loudest reason per check: five NSAIDs need one sentence, not five
    gap = False
    for d in _formulary_for(option, drugs):
        gap = gap or d not in drugs  # no formulary row, so nobody read a kidney rule for it
        for state, note, mapping, key in ((*dosing.allergy_check(d, p), ALLERGY_VERDICT, "allergy"),
                                          (*dosing.kidney_check(d, p), KIDNEY_VERDICT, "kidneys")):
            gap = gap or state == "not_checked"
            v = mapping.get(state)
            if v is None:
                continue
            if key not in why or VERDICT_RANK.index(v) < why[key][0]:
                why[key] = (VERDICT_RANK.index(v), note)
            if VERDICT_RANK.index(v) < VERDICT_RANK.index(worst):
                worst, by = v, key
    return worst, by, [why[k][1] for k in ("allergy", "kidneys") if k in why], gap


def _risk(p: Patient, enc: Encounter | None, age: int | None) -> list[dict]:
    """The risk agent's part: numbers already in the record, read the same way the calculators read them."""
    out = []
    if p.egfr is not None:
        if p.egfr < 30:
            out.append({"name": "Kidney function", "value": f"eGFR {p.egfr:g}", "tone": "critical",
                        "note": "Severely reduced: many doses need cutting or the medicine avoiding."})
        elif p.egfr < 60:
            out.append({"name": "Kidney function", "value": f"eGFR {p.egfr:g}", "tone": "warn",
                        "note": "Reduced: check kidney dose advice (gabapentin, NSAIDs, allopurinol)."})
        else:
            out.append({"name": "Kidney function", "value": f"eGFR {p.egfr:g}", "tone": "ok", "note": "No kidney dose change needed."})
    else:  # the card says it checked the kidneys, so a gap has to be on the card, not left out of it
        out.append({"name": "Kidney function", "value": "Not recorded", "tone": "warn",
                    "note": "No eGFR on record, so kidney dosing was not checked."})
    v = (enc.vitals if enc else None) or {}
    if all(v.get(k) is not None for k in ("rr", "spo2", "sbp", "hr", "temp")):
        from app.calc import CALC_BY_NAME

        try:
            r = CALC_BY_NAME["assist.news2"].fn({**{k: v[k] for k in ("rr", "spo2", "sbp", "hr", "temp")},
                                                  "consciousness": "A" if (v.get("gcs") or 15) >= 15 else "CVPU"})
            out.append({"name": "Early warning (NEWS2)", "value": str(r["score"]), "tone": r["tone"], "note": r["summary"]})
        except (ValueError, KeyError):
            pass
    if age is not None and age >= 65:
        out.append({"name": "Age", "value": f"{age}", "tone": "info", "note": "65 or over: start low, watch for falls and bleeding."})
    if p.allergies:
        out.append({"name": "Allergies", "value": ", ".join(p.allergies), "tone": "warn", "note": "Checked again on every prescription line."})
    elif dosing.allergy_status(p) == "none_confirmed":
        out.append({"name": "Allergies", "value": "None, confirmed", "tone": "ok", "note": "No known allergies, confirmed with the patient."})
    else:
        out.append({"name": "Allergies", "value": "Not confirmed", "tone": "warn", "note": "Allergies not confirmed: ask the patient before prescribing."})
    return out


def build(get, select_all, patient_id: int, drug_name: str | None = None, question: str | None = None) -> dict:
    """The card. `get` and `select_all` read the database (a tool's context, or a session in a route)."""
    p = get(Patient, patient_id)
    if p is None:
        raise ValueError(f"No patient {patient_id}.")
    encs = select_all(select(Encounter).where(Encounter.patient_id == p.id).order_by(Encounter.arrived_at.desc()))
    enc = next((e for e in encs if e.status != "discharged"), encs[0] if encs else None)
    age = _age(p)
    results = p.pgx or []
    complaint = enc.chief_complaint if enc else None

    evidence = cohort.patients_like_mine(age=age, sex=p.sex if p.sex in ("M", "F") else None, results=results,
                                         complaint=complaint, drug=drug_name, question=question)
    cond = cohort.CONDITIONS.get(next((c.key for c in cohort.CONDITIONS.values() if c.label == evidence.get("condition")), ""))

    drugs = [d for d in select_all(select(FormularyDrug)) if isinstance(d, FormularyDrug)]
    options = []
    for o in evidence.get("options") or []:
        f = pgx.check(o["drug"], results)
        gene_verdict = f[0].severity if f else "ok"
        verdict, by, why, gap = _option_verdict(o["drug"], gene_verdict, drugs, p)
        options.append({**o, "gene_verdict": gene_verdict, "gene_message": f[0].message if f else None,
                        "verdict": verdict, "verdict_by": by,
                        "verdict_label": GENES_ONLY if verdict == "ok" and gap else VERDICT_LABEL[(verdict, by)],
                        "warnings": why})
    named = None
    if drug_name:
        f = pgx.check(drug_name, results)
        named = {"drug": drug_name, "verdict": f[0].severity if f else "ok", "findings": [x.as_dict() for x in f]}

    missing = sorted({cond.gene} - {pgx.gene_key(r.get("gene")) for r in results}) if cond else []
    risk = _risk(p, enc, age)
    nxt = [{"tool": t, "label": lab} for t, lab in NEXT_CALCS.get(cond.key if cond else "", [])]

    lines = []
    acts = pgx.actionable(results)
    if acts:
        for a in acts:
            lines.append(f"Genes: {a['gene']}. {'Avoid' if a['severity'] == 'block' else 'Caution with'} "
                         f"{', '.join(a['drugs'])}.")
    elif results:
        lines.append(f"Genes: {', '.join(pgx.label(r) for r in results)}. Nothing on record changes prescribing.")
    else:
        lines.append("Genes: no results on record.")
    if missing:
        lines.append(f"No {', '.join(missing)} result: test before choosing if you can.")
    if named:
        if named["verdict"] == "ok" and not pgx.genes_for(drug_name):
            lines.append(f"{drug_name}: no gene rule for this medicine.")
        else:
            lines.append(f"{drug_name}: " + ({"block": "blocked by the gene check.", "warn": "gene warning.",
                                              "info": "genes not checked yet.", "ok": "no gene problem found."}[named["verdict"]]))
    # A medicine whose gene was never tested is not a medicine "without a gene problem": say which it is.
    clear = [o["drug"] for o in options if o["verdict"] == "ok"]
    untested = [o["drug"] for o in options if o["verdict"] == "info"]
    flagged = [f"{o['drug']} ({o['verdict_label'].lower()})" for o in options if o["verdict"] in ("block", "warn")]
    if options:
        lines.append(f"Options with nothing to flag: {', '.join(clear) or 'none'}.")
    if flagged:
        lines.append(f"Flagged for this patient: {', '.join(flagged)}.")
    if untested:
        lines.append(f"Genes not checked yet for: {', '.join(untested)}.")
    if evidence.get("available"):
        lines.append(f"Patients like this one: {evidence['summary']}")
    for r in risk:
        if r["tone"] in ("warn", "critical"):
            lines.append(f"{r['name']}: {r['value']}. {r['note']}")

    return {
        "patient": {"id": p.id, "name": p.full_name, "mrn": p.mrn, "age": age, "sex": p.sex},
        "encounter_id": enc.id if enc else None, "complaint": complaint,
        "condition": evidence.get("condition"),
        "genes": {"results": [pgx.label(r) for r in results], "actionable": acts, "missing": missing},
        "drug": named, "options": options, "risk": risk, "next_calcs": nxt,
        "evidence": {k: evidence.get(k) for k in ("available", "label", "matched_on", "n", "caveats", "basis", "trace", "summary")},
        "lines": lines, "summary": " ".join(lines), "advisory": ADVISORY, "sources": [pgx.SOURCE_NOTE, cohort.LABEL],
    }


@tool("precision.review", Tier.T0)
def precision_review(ctx, patient_id: int, drug_name: str | None = None, question: str | None = None) -> dict:
    """Genes, risk and similar patients for one patient on one card. Read only; the prescriber decides."""
    return build(ctx.get, ctx.select, int(patient_id), drug_name, question)
