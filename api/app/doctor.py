"""Diagnosis and prescription for every doctor: write down your own thinking, then compare it with HEAL's.

Both are second opinions, never orders:
  doctor.diagnosis_compare     you pick the presentation, tick what you found and give your diagnosis. HEAL ranks a
                               differential from the same findings with a fixed, published-style feature table (so the
                               same answers give the same ranking), adds the can't-miss diagnoses and the tests that
                               would separate them, and shows where you and HEAL agree and differ. A language model, when
                               one is configured, only writes a short commentary on that comparison. Changes nothing
                               unless you ask to file it as a draft note, which you then read and sign (T1).
  doctor.prescription_compare  you write your prescription line by line. Each line is checked against the formulary
                               dose for this patient (app/dosing.py: weight, kidney function, allergies), the daily
                               maximum, duplicate classes and common interactions. Sending it creates one medication
                               order per line for your own signature, then pharmacy verifies (T2).

The feature table is decision support for comparison, not a diagnostic engine: it is deliberately small and says so.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from sqlalchemy import select

from app import pgx
from app.autonomy import tool
from app.dosing import FREQ_PER_DAY, DosingError, allergy_check, compute_dose, per_day  # noqa: F401  (FREQ_PER_DAY and per_day live in app/dosing.py now, one table for the app)
from app.models import ClinicalNote, Encounter, FormularyDrug, Patient, Tier

ADVISORY = "Second opinion for comparison only. You examine the patient and decide."


@dataclass(frozen=True)
class Dx:
    name: str
    features: dict[str, int]  # finding -> weight (negative argues against)
    cant_miss: bool = False
    tests: tuple[str, ...] = ()
    treat: tuple[str, ...] = ()  # formulary drugs often used, for the prescription comparison


@dataclass(frozen=True)
class Presentation:
    key: str
    label: str
    symptoms: tuple[str, ...]
    signs: tuple[str, ...]
    results: tuple[str, ...]
    dx: tuple[Dx, ...] = field(default=())


# Vitals the record already holds become findings on their own (see _vital_findings).
VITAL = ("Heart rate over 100", "Temperature 38 or more", "SpO2 under 94%", "Systolic BP under 90", "Respiratory rate over 22")

PRESENTATIONS: list[Presentation] = [
    Presentation("chest_pain", "Chest pain",
                 ("Central, crushing pain", "Radiates to arm or jaw", "Sweating", "Pleuritic (worse on breathing in)", "Tearing pain to the back",
                  "Sudden onset", "Worse on exertion", "Reproducible on pressing", "Burning, after meals", "Breathless", "Recent long journey or surgery"),
                 ("Unequal arm blood pressures", "New murmur", "Calf swelling", "Reduced breath sounds one side", "Chest wall tender", "Pericardial rub"),
                 ("ECG ST elevation", "ECG ST depression or T inversion", "Troponin raised", "D-dimer raised", "Chest X-ray: pneumothorax", "Chest X-ray: wide mediastinum", "Chest X-ray: normal"),
                 (Dx("Acute coronary syndrome", {"Central, crushing pain": 3, "Radiates to arm or jaw": 2, "Sweating": 2, "Worse on exertion": 1,
                                                  "ECG ST elevation": 4, "ECG ST depression or T inversion": 3, "Troponin raised": 4, "Reproducible on pressing": -2, "Pleuritic (worse on breathing in)": -1},
                     True, ("Serial ECGs", "High-sensitivity troponin at 0 and 3 h"), ("Aspirin", "Clopidogrel", "Enoxaparin", "Morphine IV")),
                  Dx("Pulmonary embolism", {"Pleuritic (worse on breathing in)": 2, "Breathless": 2, "Sudden onset": 1, "Recent long journey or surgery": 2,
                                             "Calf swelling": 3, "Heart rate over 100": 1, "SpO2 under 94%": 2, "D-dimer raised": 2}, True,
                     ("Wells score", "D-dimer if low probability", "CT pulmonary angiogram"), ("Enoxaparin",)),
                  Dx("Aortic dissection", {"Tearing pain to the back": 4, "Sudden onset": 2, "Unequal arm blood pressures": 3, "Chest X-ray: wide mediastinum": 3,
                                            "Systolic BP under 90": 1}, True, ("CT aortogram",), ()),
                  Dx("Pneumothorax", {"Pleuritic (worse on breathing in)": 2, "Sudden onset": 2, "Breathless": 2, "Reduced breath sounds one side": 3,
                                       "Chest X-ray: pneumothorax": 5}, True, ("Chest X-ray",), ()),
                  Dx("Pericarditis", {"Pleuritic (worse on breathing in)": 2, "Pericardial rub": 4, "ECG ST elevation": 1}, False, ("ECG", "Echocardiogram"), ("Ibuprofen",)),
                  Dx("Musculoskeletal chest pain", {"Reproducible on pressing": 3, "Chest wall tender": 3, "Chest X-ray: normal": 1}, False, (), ("Paracetamol PO", "Ibuprofen")),
                  Dx("Gastro-oesophageal reflux", {"Burning, after meals": 3, "Central, crushing pain": -1}, False, (), ("Omeprazole",)))),
    Presentation("breathless", "Shortness of breath",
                 ("Sudden onset", "Wheeze", "Cough with sputum", "Fever", "Leg swelling", "Lying flat makes it worse", "Known asthma or COPD", "Pleuritic pain", "Recent long journey or surgery"),
                 ("Wheeze on listening", "Crackles at the bases", "Bronchial breathing", "Raised JVP", "Calf swelling", "Reduced breath sounds one side"),
                 ("Chest X-ray: consolidation", "Chest X-ray: congestion", "Chest X-ray: pneumothorax", "BNP raised", "D-dimer raised", "CRP raised"),
                 (Dx("Pneumonia", {"Cough with sputum": 2, "Fever": 2, "Temperature 38 or more": 1, "Bronchial breathing": 2, "Chest X-ray: consolidation": 4, "CRP raised": 2},
                     False, ("Chest X-ray", "CURB-65", "Blood cultures"), ("Amoxicillin", "Clarithromycin", "Ceftriaxone", "Azithromycin")),
                  Dx("Acute heart failure", {"Lying flat makes it worse": 3, "Leg swelling": 2, "Crackles at the bases": 2, "Raised JVP": 3, "Chest X-ray: congestion": 3, "BNP raised": 3},
                     True, ("BNP", "Echocardiogram", "ECG"), ("Furosemide IV",)),
                  Dx("Asthma or COPD exacerbation", {"Wheeze": 2, "Wheeze on listening": 3, "Known asthma or COPD": 3, "Cough with sputum": 1},
                     False, ("Peak flow", "Blood gas"), ("Salbutamol neb", "Hydrocortisone")),
                  Dx("Pulmonary embolism", {"Sudden onset": 2, "Pleuritic pain": 2, "Recent long journey or surgery": 2, "Calf swelling": 3, "SpO2 under 94%": 1, "D-dimer raised": 2},
                     True, ("Wells score", "CT pulmonary angiogram"), ("Enoxaparin",)),
                  Dx("Pneumothorax", {"Sudden onset": 2, "Reduced breath sounds one side": 3, "Chest X-ray: pneumothorax": 5}, True, ("Chest X-ray",), ()))),
    Presentation("fever", "Fever",
                 ("Rigors", "Cough", "Burning urine", "Loin pain", "Headache and stiff neck", "Diarrhoea", "Skin redness or swelling", "Confusion", "Recent travel"),
                 ("Neck stiffness", "Non-blanching rash", "Crackles", "Loin tenderness", "Hot, red skin", "Line or wound looks infected"),
                 ("Lactate over 2", "White cells raised", "CRP raised", "Urine nitrites", "Chest X-ray: consolidation", "Dengue NS1 positive", "Platelets low"),
                 (Dx("Sepsis", {"Rigors": 1, "Confusion": 2, "Heart rate over 100": 1, "Systolic BP under 90": 3, "Respiratory rate over 22": 2, "Lactate over 2": 3,
                                 "Temperature 38 or more": 1}, True, ("Blood cultures before antibiotics", "Lactate", "Sepsis six"), ("Piperacillin-tazobactam", "Ceftriaxone")),
                  Dx("Urinary tract infection or pyelonephritis", {"Burning urine": 3, "Loin pain": 2, "Loin tenderness": 2, "Urine nitrites": 3},
                     False, ("Urine culture", "U&E"), ("Ceftriaxone", "Co-trimoxazole")),
                  Dx("Pneumonia", {"Cough": 2, "Crackles": 2, "Chest X-ray: consolidation": 4}, False, ("Chest X-ray", "CURB-65"), ("Amoxicillin", "Clarithromycin")),
                  Dx("Meningitis", {"Headache and stiff neck": 3, "Neck stiffness": 3, "Non-blanching rash": 4, "Confusion": 1}, True,
                     ("Blood cultures", "Lumbar puncture if safe"), ("Ceftriaxone",)),
                  Dx("Cellulitis", {"Skin redness or swelling": 3, "Hot, red skin": 3}, False, ("Mark the edge",), ("Amoxicillin-clavulanate", "Cefuroxime")),
                  Dx("Dengue", {"Recent travel": 1, "Platelets low": 3, "Dengue NS1 positive": 5, "Headache and stiff neck": -1}, True,
                     ("Dengue NS1 and serology", "Daily FBC and haematocrit"), ("Paracetamol PO",)))),
    Presentation("abdominal_pain", "Abdominal pain",
                 ("Right lower pain", "Started around the navel and moved", "Right upper pain after fatty food", "Epigastric pain to the back", "Colicky loin to groin pain",
                  "Vomiting", "Not opened bowels or passed wind", "Diarrhoea", "Missed period", "Blood in urine"),
                 ("Rebound or guarding", "Murphy's sign", "Distended abdomen", "Tender right iliac fossa", "Pulsatile mass", "Rigid abdomen"),
                 ("Lipase raised", "Pregnancy test positive", "White cells raised", "Blood in urine dipstick", "Ultrasound: gallstones", "X-ray: dilated bowel"),
                 (Dx("Appendicitis", {"Right lower pain": 3, "Started around the navel and moved": 3, "Tender right iliac fossa": 3, "Rebound or guarding": 2, "White cells raised": 1},
                     True, ("Alvarado score", "Ultrasound or CT"), ("Metronidazole", "Cefuroxime")),
                  Dx("Biliary colic or cholecystitis", {"Right upper pain after fatty food": 3, "Murphy's sign": 3, "Ultrasound: gallstones": 3}, False, ("Liver function", "Ultrasound"), ()),
                  Dx("Acute pancreatitis", {"Epigastric pain to the back": 3, "Vomiting": 1, "Lipase raised": 4}, True, ("Lipase", "Glasgow score"), ()),
                  Dx("Renal colic", {"Colicky loin to groin pain": 4, "Blood in urine": 2, "Blood in urine dipstick": 2}, False, ("CT KUB",), ("Diclofenac", "Morphine IV")),
                  Dx("Bowel obstruction", {"Not opened bowels or passed wind": 3, "Vomiting": 2, "Distended abdomen": 3, "X-ray: dilated bowel": 3}, True, ("CT abdomen",), ()),
                  Dx("Ectopic pregnancy", {"Missed period": 3, "Pregnancy test positive": 4, "Right lower pain": 1}, True, ("Pregnancy test", "Pelvic ultrasound"), ()),
                  Dx("Ruptured aortic aneurysm", {"Pulsatile mass": 4, "Systolic BP under 90": 3, "Epigastric pain to the back": 1}, True, ("Bedside ultrasound", "CT aortogram"), ()),
                  Dx("Gastroenteritis", {"Diarrhoea": 3, "Vomiting": 2, "Rebound or guarding": -2}, False, ("Stool culture if bloody",), ("Ondansetron",)))),
    Presentation("headache", "Headache",
                 ("Thunderclap, worst ever", "Gradual, over days", "Fever", "Neck stiffness", "Visual aura", "One-sided throbbing", "Worse in the morning", "Jaw pain on chewing", "Over 50 years old", "Pregnant or just delivered"),
                 ("Neck stiffness on exam", "Papilloedema", "Focal neurological deficit", "Tender temporal artery", "Reduced consciousness"),
                 ("CT head: bleed", "CT head: normal", "ESR raised", "Raised BP over 160/110"),
                 (Dx("Subarachnoid haemorrhage", {"Thunderclap, worst ever": 5, "Neck stiffness on exam": 2, "Reduced consciousness": 2, "CT head: bleed": 5}, True,
                     ("CT head within 6 h", "Lumbar puncture if CT normal after 6 h"), ()),
                  Dx("Meningitis", {"Fever": 3, "Neck stiffness": 3, "Neck stiffness on exam": 3, "Temperature 38 or more": 1}, True, ("Blood cultures", "Lumbar puncture"), ("Ceftriaxone",)),
                  Dx("Migraine", {"Visual aura": 3, "One-sided throbbing": 3, "Thunderclap, worst ever": -3}, False, (), ("Paracetamol PO", "Ibuprofen", "Metoclopramide")),
                  Dx("Giant cell arteritis", {"Over 50 years old": 1, "Jaw pain on chewing": 3, "Tender temporal artery": 3, "ESR raised": 3}, True, ("ESR and CRP", "Temporal artery biopsy"), ()),
                  Dx("Raised intracranial pressure or mass", {"Worse in the morning": 2, "Gradual, over days": 1, "Papilloedema": 4, "Focal neurological deficit": 3}, True, ("CT head",), ()),
                  Dx("Pre-eclampsia", {"Pregnant or just delivered": 3, "Raised BP over 160/110": 4, "Visual aura": 1}, True, ("Urine protein", "Platelets and liver function"), ()))),
    Presentation("weakness", "Weakness or numbness on one side",
                 ("Sudden onset", "Face droop", "Speech difficulty", "Started over hours", "Headache", "Known atrial fibrillation", "Diabetic on insulin"),
                 ("Arm drift", "Facial weakness", "Reduced consciousness", "Neck stiffness"),
                 ("Glucose under 4", "CT head: bleed", "CT head: normal"),
                 (Dx("Ischaemic stroke", {"Sudden onset": 2, "Face droop": 3, "Speech difficulty": 2, "Arm drift": 3, "Known atrial fibrillation": 2, "CT head: normal": 1},
                     True, ("CT head now", "Time last known well", "NIHSS"), ("Aspirin",)),
                  Dx("Haemorrhagic stroke", {"Sudden onset": 2, "Headache": 2, "Reduced consciousness": 2, "CT head: bleed": 5}, True, ("CT head now",), ()),
                  Dx("Hypoglycaemia", {"Diabetic on insulin": 2, "Glucose under 4": 5}, True, ("Capillary glucose",), ()),
                  Dx("Transient ischaemic attack", {"Sudden onset": 1, "Started over hours": -1}, False, ("ABCD2 score", "Carotid Doppler"), ("Aspirin", "Clopidogrel")))),
    Presentation("collapse", "Collapse or fainting",
                 ("Warning signs (hot, sweaty)", "No warning", "During exercise", "On standing up", "Palpitations", "Jerking movements", "Tongue bitten", "Confused afterwards", "Chest pain"),
                 ("Postural drop in BP", "Murmur", "Injury from the fall"),
                 ("ECG: arrhythmia or block", "ECG: long QT", "Haemoglobin low", "Glucose under 4"),
                 (Dx("Vasovagal syncope", {"Warning signs (hot, sweaty)": 3, "No warning": -2, "During exercise": -2}, False, ("ECG",), ()),
                  Dx("Cardiac arrhythmia", {"No warning": 2, "Palpitations": 2, "During exercise": 2, "ECG: arrhythmia or block": 4, "ECG: long QT": 3}, True, ("ECG", "Cardiac monitoring"), ()),
                  Dx("Orthostatic hypotension", {"On standing up": 3, "Postural drop in BP": 4}, False, ("Lying and standing BP",), ()),
                  Dx("Seizure", {"Jerking movements": 2, "Tongue bitten": 3, "Confused afterwards": 3}, False, ("Glucose", "CT head if first seizure"), ()),
                  Dx("Aortic stenosis", {"During exercise": 2, "Murmur": 3}, True, ("Echocardiogram",), ()),
                  Dx("Bleeding (GI or other)", {"Haemoglobin low": 3, "Heart rate over 100": 1, "Systolic BP under 90": 2}, True, ("FBC", "Rectal examination"), ()))),
]
BY_KEY = {p.key: p for p in PRESENTATIONS}


def presentations() -> list[dict]:
    return [{"key": p.key, "label": p.label, "symptoms": list(p.symptoms), "signs": list(p.signs), "results": list(p.results),
             "diagnoses": [d.name for d in p.dx]} for p in PRESENTATIONS]


def merge(keys: list[str]) -> Presentation:
    """Several presentations at once (chest pain with breathlessness, fever with headache): one combined table.

    Findings are pooled without repeats; a diagnosis listed under more than one presentation is merged, keeping the
    stronger weight for each finding, so it is ranked once on all the evidence."""
    ps = [BY_KEY[k] for k in dict.fromkeys(keys) if k in BY_KEY]
    if not ps:
        raise ValueError("Pick the presentation.")
    if len(ps) == 1:
        return ps[0]
    pool = lambda attr: tuple(dict.fromkeys(x for p in ps for x in getattr(p, attr)))  # noqa: E731
    dx: dict[str, Dx] = {}
    for p in ps:
        for d in p.dx:
            if d.name not in dx:
                dx[d.name] = d
                continue
            o = dx[d.name]
            feats = dict(o.features)
            for f, w in d.features.items():
                feats[f] = w if f not in feats else (max(feats[f], w) if w > 0 or feats[f] > 0 else min(feats[f], w))
            dx[d.name] = Dx(d.name, feats, o.cant_miss or d.cant_miss, tuple(dict.fromkeys(o.tests + d.tests)), tuple(dict.fromkeys(o.treat + d.treat)))
    return Presentation("+".join(p.key for p in ps), " with ".join([ps[0].label, *[p.label.lower() for p in ps[1:]]]),
                        pool("symptoms"), pool("signs"), pool("results"), tuple(dx.values()))


def _vital_findings(enc: Encounter | None) -> list[str]:
    v = (enc.vitals or {}) if enc else {}
    out = []
    if (v.get("hr") or 0) > 100:
        out.append("Heart rate over 100")
    if (v.get("temp") or 0) >= 38:
        out.append("Temperature 38 or more")
    if v.get("spo2") and v["spo2"] < 94:
        out.append("SpO2 under 94%")
    if v.get("sbp") and v["sbp"] < 90:
        out.append("Systolic BP under 90")
    if (v.get("rr") or 0) > 22:
        out.append("Respiratory rate over 22")
    return out


def _norm(s: str) -> str:
    return re.sub(r"[^a-z]", "", s.lower())


def _same(a: str, b: str) -> bool:
    x, y = _norm(a), _norm(b)
    return bool(x) and bool(y) and (x == y or x in y or y in x)


def rank(p: Presentation, findings: set[str]) -> list[dict]:
    out = []
    for d in p.dx:
        hits = [(f, w) for f, w in d.features.items() if f in findings]
        score = sum(w for _, w in hits)
        top = sum(w for w in d.features.values() if w > 0) or 1
        out.append({"name": d.name, "score": score, "fit": max(0.0, min(1.0, score / top)), "cant_miss": d.cant_miss,
                    "for": [f for f, w in hits if w > 0], "against": [f for f, w in hits if w < 0], "tests": list(d.tests)})
    out.sort(key=lambda r: (-r["score"], not r["cant_miss"], r["name"]))
    for r in out:
        r["likelihood"] = "high" if r["fit"] >= 0.45 and r["score"] >= 4 else "medium" if r["score"] >= 2 else "low"
    return out


def _context(ctx, encounter_id: int) -> tuple[Encounter, Patient]:
    enc = ctx.get(Encounter, int(encounter_id))
    if enc is None:
        raise ValueError(f"No visit {encounter_id}.")
    return enc, ctx.get(Patient, enc.patient_id)


@tool("doctor.diagnosis_compare", Tier.T1)
def diagnosis_compare(ctx, encounter_id: int, my_diagnosis: str, presentation: str = "", presentations: list | None = None,
                      findings: list | None = None, my_differentials: list | None = None, other_findings: list | None = None,
                      onset: str = "", file_note: bool = False, set_aside: list | None = None) -> dict:
    """Compare your diagnosis with HEAL's ranked differential from the same findings. Changes nothing unless you file it.

    `presentations` takes several at once; `presentation` (one key) still works. `other_findings` are findings you typed
    that HEAL's table doesn't know: they go in the note but can't move the ranking."""
    p = merge([str(k) for k in (presentations or [])] or [str(presentation)])
    if not str(my_diagnosis or "").strip():
        raise ValueError("Write your working diagnosis first, so there is something to compare.")
    enc, patient = _context(ctx, encounter_id)
    # Charted vitals start as findings; the doctor can set any aside (a fast pulse from pain, say).
    aside = {str(x) for x in (set_aside or [])}
    auto = [f for f in _vital_findings(enc) if f not in aside]
    found = {str(f) for f in (findings or [])} | set(auto)
    extra = [str(x).strip() for x in (other_findings or []) if str(x).strip()]
    ranked = rank(p, found)
    mine = [str(my_diagnosis).strip(), *[str(x).strip() for x in (my_differentials or []) if str(x).strip()]]
    top3 = [r["name"] for r in ranked if r["score"] > 0][:3]
    lead = ranked[0] if ranked and ranked[0]["score"] > 0 else None

    in_table = any(_same(mine[0], r["name"]) for r in ranked)
    if lead and _same(mine[0], lead["name"]):
        verdict, tone = "Agrees: HEAL ranks your diagnosis first on these findings.", "ok"
    elif any(_same(mine[0], n) for n in top3):
        verdict, tone = f"Close: your diagnosis is in HEAL's top three. HEAL leans towards {lead['name']}.", "info"
    elif not in_table:
        verdict, tone = ("HEAL's table doesn't cover your diagnosis, so it can't rank it. That doesn't make it wrong; "
                         "check the can't-miss list below."), "info"
    elif lead:
        verdict, tone = f"Differs: on these findings HEAL ranks {lead['name']} first.", "warn"
    else:
        verdict, tone = "Not enough findings ticked for HEAL to rank anything yet.", "info"
    missed = [r["name"] for r in ranked if r["cant_miss"] and r["score"] > 0 and not any(_same(m, r["name"]) for m in mine)]
    also = [n for n in top3 if not any(_same(m, n) for m in mine)]
    tests = list(dict.fromkeys(t for r in ranked[:3] if r["score"] > 0 for t in r["tests"]))[:6]

    commentary = None
    try:
        from app import knowledge
        from app.llm import get_llm

        system, refs = knowledge.ground(
            "You are a senior clinician giving a colleague a brief second opinion. In at most 3 plain sentences, comment on "
            "how their diagnosis compares with the ranked list, naming the single finding or test that would best separate "
            "the top options. Do not add diagnoses, doses or treatment that are not in the input.",
            f"{p.label} {mine[0]} " + " ".join(r["name"] for r in ranked[:3]), k=3)
        text = get_llm().complete(
            system=system,
            user=f"Presentation: {p.label}. Findings: {', '.join(sorted(found) + extra) or 'none'}. Their diagnosis: {mine[0]}. "
                 f"Their differentials: {', '.join(mine[1:]) or 'none'}. HEAL ranking: "
                 + "; ".join(f"{r['name']} (score {r['score']}, for: {', '.join(r['for']) or 'none'})" for r in ranked[:4]),
            max_tokens=160)
        commentary = text.strip() if text and "offline" not in text.lower()[:40] else None
    except Exception:  # noqa: BLE001
        commentary, refs = None, []

    out = {"presentation": p.label, "patient": patient.full_name, "findings": sorted(found), "from_record": auto, "other_findings": extra, "onset": onset or None,
           "mine": mine, "ranked": ranked, "verdict": verdict, "tone": tone, "cant_miss_not_listed": missed,
           "heal_also_considers": also, "tests": tests, "commentary": commentary, "references": refs if commentary else [], "advisory": ADVISORY}
    if file_note:
        body = "\n\n".join([
            f"PRESENTATION:\n{p.label}" + (f" (onset: {onset})" if onset else ""),
            f"FINDINGS:\n{'; '.join(sorted(found)) or 'not documented'}",
            *([f"OTHER FINDINGS (not in HEAL's table):\n{'; '.join(extra)}"] if extra else []),
            f"MY WORKING DIAGNOSIS:\n{mine[0]}",
            f"MY DIFFERENTIALS:\n{'; '.join(mine[1:]) or 'none listed'}",
            "HEAL RANKING (decision support):\n" + "\n".join(f"{i}. {r['name']} ({r['likelihood']})" for i, r in enumerate(ranked[:5], 1)),
            f"CAN'T-MISS TO CONSIDER:\n{'; '.join(missed) or 'none beyond those listed'}",
            f"TESTS THAT WOULD HELP:\n{'; '.join(tests) or 'none suggested'}",
            f"COMPARISON:\n{verdict}",
        ])
        n = ClinicalNote(encounter_id=enc.id, department=enc.department, kind="diagnosis_compare",
                         title=f"Diagnostic reasoning: {patient.full_name}", body=body, drafted_by_agent=ctx.agent.name,
                         requested_by=ctx.agent_for, status="draft")
        ctx.db.add(n)
        ctx.db.flush()
        out.update({"note_id": n.id, "title": n.title, "body": body})
    return out


# ---------------------------------------------------------------- prescription
FREQUENCIES = ["once", "every 4 h PRN", "every 4 h", "every 6 h", "every 6 h PRN", "every 8 h", "every 8 h PRN", "every 12 h", "every 24 h"]
INTERACTIONS = [
    ({"NSAID"}, {"Anticoagulant", "Antiplatelet"}, "NSAID with an anticoagulant or antiplatelet raises bleeding risk."),
    ({"Opioid"}, {"Opioid"}, "Two opioids together: watch for sedation and breathing."),
    ({"Macrolide"}, {"Macrolide"}, "Two macrolides: duplicate cover and QT risk."),
    ({"Aminoglycoside"}, {"Loop diuretic", "Glycopeptide"}, "Aminoglycoside with a loop diuretic or vancomycin raises kidney and hearing toxicity."),
    ({"Anticoagulant"}, {"Antiplatelet"}, "Anticoagulant with antiplatelet: check that both are intended."),
]


def check_line(drug: FormularyDrug | None, patient: Patient, line: dict) -> dict:
    """Dose checks (below), then the gene check (app/pgx.py) against the patient's recorded gene results."""
    out = _dose_check(drug, patient, line)
    name = str(line.get("drug") or (drug.name if drug else "")).strip()
    findings = pgx.check(name, getattr(patient, "pgx", None))
    if findings:
        said = {f.message for f in findings}  # the dose check may already carry the same gene message
        out["flags"] = [f.message for f in findings] + [x for x in (out.get("flags") or []) if x not in said]
        out["genes"] = [f.as_dict() for f in findings]
        worst = findings[0].severity
        if worst == "block":
            out["verdict"] = "block"
        elif worst == "warn" and out["verdict"] in ("ok", "info"):
            out["verdict"] = "warn"
    return out


def _dose_check(drug: FormularyDrug | None, patient: Patient, line: dict) -> dict:
    name = str(line.get("drug") or "").strip()
    out = {"drug": name, "mine": line, "flags": [], "verdict": "ok"}
    if drug is None:
        out.update(verdict="unknown", flags=[f"{name or 'This drug'} isn't in the formulary, so HEAL can't check the dose."])
        return out
    try:
        dose = float(line.get("dose"))
    except (TypeError, ValueError):
        out.update(verdict="incomplete", flags=["Write the dose as a number."])
        return out
    freq = str(line.get("frequency") or drug.frequency)
    route = str(line.get("route") or drug.route)
    try:
        r = compute_dose(drug, patient)
    except DosingError as e:
        # No dose can be worked out, but the allergy check never needed one: its caution must not be lost here.
        flags, verdict = [str(e)], "warn"
        state, note = allergy_check(drug, patient)
        if state in ("blocked", "caution"):
            flags.append(note)
            verdict = "block" if state == "blocked" else "warn"
        out.update(verdict=verdict, flags=flags, heal=None)
        return out
    out["heal"] = r.as_dict()
    flags, worst = [], "ok"

    def worse(level: str):
        nonlocal worst
        order = ["ok", "info", "warn", "block"]
        worst = level if order.index(level) > order.index(worst) else worst

    if r.contraindicated:
        flags += r.warnings
        worse("block")
    else:
        if r.dose and abs(dose - r.dose) / r.dose > 0.1:
            pct = round((dose - r.dose) / r.dose * 100)
            flags.append(f"Your dose is {abs(pct)}% {'higher' if pct > 0 else 'lower'} than HEAL's {r.dose:g} {r.unit} for this patient.")
            worse("warn" if pct > 0 else "info")
        if dose > drug.max_single_dose:
            flags.append(f"Above the maximum single dose of {drug.max_single_dose:g} {drug.unit}.")
            worse("block")
        if drug.max_daily_dose and dose * per_day(freq) > drug.max_daily_dose:
            flags.append(f"{dose:g} {drug.unit} {freq} is {dose * per_day(freq):g} {drug.unit} a day, over the maximum of {drug.max_daily_dose:g}.")
            worse("block")
        if route.upper() != drug.route.upper():
            flags.append(f"Route {route} differs from the formulary route {drug.route}.")
            worse("info")
        if per_day(freq) != per_day(drug.frequency):
            flags.append(f"Frequency {freq} differs from the formulary {drug.frequency}.")
            worse("info")
        flags += [w for w in r.warnings if w not in flags]
        if r.warnings:
            worse("warn")
    state, note = allergy_check(drug, patient)  # the one allergy table, in app/dosing.py
    if state in ("blocked", "caution") and note not in flags:
        flags.append(note)
        worse("block" if state == "blocked" else "warn")
    out.update(flags=flags, verdict=worst, per_day=per_day(freq))
    return out


@tool("doctor.prescription_compare", Tier.T2, approver_role="ed_physician")
def prescription_compare(ctx, encounter_id: int, lines: list, diagnosis: str = "", send: bool = False) -> dict:
    """Check your prescription line by line against the formulary for this patient. Sending makes medication orders for your signature."""
    enc, patient = _context(ctx, encounter_id)
    if not lines:
        raise ValueError("Add at least one medicine.")
    drugs = {d.name.lower(): d for d in ctx.select(select(FormularyDrug))}
    checked = [check_line(drugs.get(str(line.get("drug", "")).lower()), patient, line) for line in lines]
    classes = [drugs[c["drug"].lower()].drug_class for c in checked if c["drug"].lower() in drugs]
    across = []
    dup = sorted({c for c in classes if classes.count(c) > 1 and c not in ("Opioid", "Macrolide")})
    for c in dup:
        across.append(f"Two medicines from the same class ({c}).")
    for a, b, msg in INTERACTIONS:
        if (a == b and sum(1 for c in classes if c in a) > 1) or (a != b and any(c in a for c in classes) and any(c in b for c in classes)):
            across.append(msg)
    usual: list[str] = []
    for p in PRESENTATIONS:
        for d in p.dx:
            if diagnosis and _same(diagnosis, d.name):
                usual += [t for t in d.treat if t.lower() in drugs]
    usual = list(dict.fromkeys(usual))
    not_used = [u for u in usual if not any(u.lower() == c["drug"].lower() for c in checked)]
    block = any(c["verdict"] == "block" for c in checked)
    out = {"patient": patient.full_name, "weight_kg": patient.weight_kg, "egfr": patient.egfr, "allergies": patient.allergies or [],
           "genes": [pgx.label(r) for r in (patient.pgx or [])], "lines": checked, "across": across, "usual_for_diagnosis": usual, "usual_not_prescribed": not_used,
           "verdict": "block" if block else "warn" if any(c["verdict"] == "warn" for c in checked) or across else "ok",
           "advisory": ADVISORY}
    if send:
        if block:
            raise ValueError("A line is blocked (allergy, gene result or over the maximum). Change it before sending.")
        ids = []
        for c in checked:
            if c["verdict"] in ("unknown", "incomplete"):
                continue
            d = drugs[c["drug"].lower()]
            m = c["mine"]
            a = ctx.propose(action="medication_order", payload={
                "drug": d.name, "dose": float(m["dose"]), "unit": d.unit, "route": m.get("route") or d.route,
                "frequency": m.get("frequency") or d.frequency, "days": m.get("days"), "contraindicated": False,
                "warnings": c["flags"], "steps": (c.get("heal") or {}).get("steps", []), "prescribed_by_doctor": True,
                "heal_dose": (c.get("heal") or {}).get("dose"), "diagnosis": diagnosis or None},
                rationale=f"Prescribed for {diagnosis}." if diagnosis else "Prescribed by the doctor.", patient_id=patient.id, encounter_id=enc.id)
            ids.append(a.id)
        out.update({"approval_ids": ids, "approval_id": ids[0] if ids else None, "waiting_for": "your signature, then pharmacy"})
    return out
