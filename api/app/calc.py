"""Deterministic clinical and operational calculators for the role assistants.

Every number here comes from a published, fixed rule (NEWS2, SOFA, Braden, MUST, NICE CTG features, Westgard ...),
so the same answers always give the same result and nothing is left to a language model. Each calculator has a
form (its questions) and a pure function that turns the answers into a result:

    {"score", "band", "tone", "summary", "breakdown": [[label, value]], "flags": [...], "actions": [...]}

How far a calculator may act is set here, not by the model:
    T0  shows the result and changes nothing (scores, flags, checks)
    T1  `record=True`: also files the result as a draft note the clinician reads and signs
    T2  `approver=...`: the result is a suggestion; it goes to the named person's approvals and counts only once signed

Calculators never control a machine and never place an order. Where a result points at treatment, the action
wording says who decides.
"""

import inspect
import math
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from app.autonomy import tool
from app.models import ClinicalNote, Encounter, Patient, Tier

ADVISORY = "Decision support only. A clinician reviews the patient and decides."


@dataclass(frozen=True)
class Q:
    """One question on a calculator's form."""

    name: str
    label: str
    type: str = "float"  # int | float | bool | choice | text
    unit: str | None = None
    options: tuple[tuple[str, str], ...] = ()  # choice: (value, label)
    required: bool = True
    help: str | None = None

    def spec(self) -> dict:
        return {"name": self.name, "label": self.label, "type": self.type, "unit": self.unit, "required": self.required,
                "help": self.help, "options": [{"value": v, "label": lab} for v, lab in self.options]}


@dataclass
class Calc:
    name: str
    display: str
    dept: str
    description: str
    fields: tuple[Q, ...]
    fn: Callable[[dict], dict]
    basis: str
    approver: str | None = None  # T2: who signs
    record: bool = False  # T1: file as a draft note
    patient: bool = True  # ask which patient (optional unless T1/T2)
    vitals: dict[str, str] = field(default_factory=dict)  # field -> encounter vitals key, filled when left blank

    @property
    def tier(self) -> str:
        return "T2" if self.approver else "T1" if self.record else "T0"

    def form(self) -> list[dict]:
        out = []
        if self.patient:
            out.append({"name": "encounter_id", "label": "Patient", "type": "encounter", "unit": None,
                        "required": self.tier != "T0", "help": None, "options": []})
        for q in self.fields:
            s = q.spec()
            if q.name in self.vitals:
                s["record"] = self.vitals[q.name]  # the form shows the chart's value and the server uses it when left blank
                s["required"] = False
                s["help"] = (s["help"] + " " if s["help"] else "") + "Leave blank to use the patient's latest charted value."
            out.append(s)
        return out


CALCS: list[Calc] = []


def calc(name, display, dept, description, *fields, basis, approver=None, record=False, patient=True, vitals=None):
    def wrap(fn):
        CALCS.append(Calc(name, display, dept, description, tuple(fields), fn, basis, approver, record, patient, vitals or {}))
        return fn
    return wrap


def yes(*names_labels) -> tuple[Q, ...]:
    return tuple(Q(n, lab, "bool", required=False) for n, lab in names_labels)


def res(score, band, tone, summary, breakdown=(), flags=(), actions=()) -> dict:
    return {"score": score, "band": band, "tone": tone, "summary": summary,
            "breakdown": [[str(a), b] for a, b in breakdown], "flags": list(flags), "actions": list(actions)}


def _num(x, label) -> float:
    if x is None or x == "":
        raise ValueError(f"{label} is needed.")
    try:
        return float(x)
    except (TypeError, ValueError):
        raise ValueError(f"{label} must be a number.") from None


def _band(x: float, cuts: list[tuple[float, Any]], last: Any):
    """First (upper bound, value) whose bound x is at or below."""
    for bound, v in cuts:
        if x <= bound:
            return v
    return last


# ================================================================ early warning and sepsis
@calc("assist.news2", "NEWS2 early warning score", "ward",
      "National Early Warning Score 2 from one set of observations, with the response it calls for.",
      Q("rr", "Respiratory rate", "int", "/min"), Q("spo2", "SpO2", "int", "%"),
      Q("spo2_scale", "SpO2 scale", "choice", options=(("1", "Scale 1 (most patients)"), ("2", "Scale 2 (target 88–92%, hypercapnic)")), required=False),
      Q("oxygen", "On supplemental oxygen", "bool", required=False),
      Q("sbp", "Systolic BP", "int", "mmHg"), Q("hr", "Pulse", "int", "/min"),
      Q("consciousness", "Consciousness", "choice", options=(("A", "Alert"), ("CVPU", "New confusion, voice, pain or unresponsive"))),
      Q("temp", "Temperature", "float", "°C"),
      basis="Royal College of Physicians NEWS2 (2017)", vitals={"rr": "rr", "spo2": "spo2", "sbp": "sbp", "hr": "hr", "temp": "temp", "consciousness": "gcs"})
def news2(a: dict) -> dict:
    rr, spo2, sbp, hr, temp = (_num(a.get(k), k.upper()) for k in ("rr", "spo2", "sbp", "hr", "temp"))
    o2 = bool(a.get("oxygen"))
    scale2 = str(a.get("spo2_scale") or "1") == "2"
    parts = [
        ("Respiratory rate", rr, 3 if rr <= 8 else 1 if rr <= 11 else 0 if rr <= 20 else 2 if rr <= 24 else 3),
    ]
    if scale2:
        s = (3 if spo2 <= 83 else 2 if spo2 <= 85 else 1 if spo2 <= 87 else 0 if spo2 <= 92 or not o2
             else 1 if spo2 <= 94 else 2 if spo2 <= 96 else 3)
    else:
        s = 3 if spo2 <= 91 else 2 if spo2 <= 93 else 1 if spo2 <= 95 else 0
    parts += [
        (f"SpO2 (scale {'2' if scale2 else '1'})", spo2, s),
        ("Air or oxygen", "oxygen" if o2 else "air", 2 if o2 else 0),
        ("Systolic BP", sbp, 3 if sbp <= 90 else 2 if sbp <= 100 else 1 if sbp <= 110 else 0 if sbp <= 219 else 3),
        ("Pulse", hr, 3 if hr <= 40 else 1 if hr <= 50 else 0 if hr <= 90 else 1 if hr <= 110 else 2 if hr <= 130 else 3),
        ("Consciousness", a.get("consciousness") or "A", 0 if (a.get("consciousness") or "A") == "A" else 3),
        ("Temperature", temp, 3 if temp <= 35.0 else 1 if temp <= 36.0 else 0 if temp <= 38.0 else 1 if temp <= 39.0 else 2),
    ]
    total = sum(p[2] for p in parts)
    red = any(p[2] == 3 for p in parts)
    if total >= 7:
        band, tone, act = "High", "critical", ["Emergency assessment by a team with critical care skills now",
                                                "Continuous monitoring of vital signs", "Consider transfer to a higher level of care"]
    elif total >= 5:
        band, tone, act = "Medium", "warn", ["Urgent review by a clinician with acute illness skills", "Observations at least hourly"]
    elif red:
        band, tone, act = "Low–medium (a single parameter scores 3)", "warn", ["Urgent ward-based review by a doctor", "Observations at least hourly"]
    elif total >= 1:
        band, tone, act = "Low", "info", ["Inform the nurse in charge", "Observations every 4–6 hours"]
    else:
        band, tone, act = "Low", "ok", ["Routine observations, at least every 12 hours"]
    return res(total, band, tone, f"NEWS2 {total}: {band.lower()} clinical risk.",
               [(f"{n} ({v})", f"+{p}") for n, v, p in parts], [f"{n} scores 3" for n, _, p in parts if p == 3], act)


@calc("assist.qsofa_sepsis", "Sepsis screen (qSOFA)", "ed",
      "Quick SOFA from three bedside signs, plus whether infection is suspected.",
      Q("rr", "Respiratory rate", "int", "/min"), Q("sbp", "Systolic BP", "int", "mmHg"),
      Q("altered_mentation", "Altered mentation (GCS below 15)", "bool", required=False),
      Q("suspected_infection", "Infection suspected", "bool", required=False),
      basis="Sepsis-3 qSOFA (Seymour et al., JAMA 2016)", vitals={"rr": "rr", "sbp": "sbp"})
def qsofa(a: dict) -> dict:
    rr, sbp = _num(a.get("rr"), "Respiratory rate"), _num(a.get("sbp"), "Systolic BP")
    parts = [("Respiratory rate ≥ 22", rr >= 22), ("Systolic BP ≤ 100", sbp <= 100), ("Altered mentation", bool(a.get("altered_mentation")))]
    n = sum(p[1] for p in parts)
    inf = bool(a.get("suspected_infection"))
    if n >= 2 and inf:
        return res(n, "Positive", "critical", f"qSOFA {n} with suspected infection: high risk of a poor outcome.",
                   [(p, "yes" if v else "no") for p, v in parts], ["Possible sepsis"],
                   ["Senior review now", "Start the sepsis pathway (cultures, lactate, a doctor decides on antibiotics within 1 hour)"])
    return res(n, "Positive" if n >= 2 else "Negative", "warn" if n >= 2 else "ok",
               f"qSOFA {n}" + ("" if inf else ", infection not suspected") + ".",
               [(p, "yes" if v else "no") for p, v in parts], [],
               ["qSOFA is a prompt, not a diagnosis: keep reassessing"] if n < 2 else ["Look for infection and organ dysfunction"])


# ================================================================ ICU
CARDIO = (("0", "MAP 70 or more, no support"), ("1", "MAP below 70"), ("2", "Dopamine ≤ 5 or any dobutamine"),
          ("3", "Dopamine > 5, or noradrenaline/adrenaline ≤ 0.1 µg/kg/min"), ("4", "Dopamine > 15, or noradrenaline/adrenaline > 0.1 µg/kg/min"))


@calc("assist.sofa", "SOFA score", "icu", "Sequential Organ Failure Assessment from today's charted values.",
      Q("pf_ratio", "PaO2/FiO2", "float", "mmHg"), Q("ventilated", "On ventilatory support", "bool", required=False),
      Q("platelets", "Platelets", "float", "×10⁹/L"), Q("bilirubin", "Bilirubin", "float", "µmol/L"),
      Q("cardio", "Circulation", "choice", options=CARDIO), Q("gcs", "Glasgow Coma Scale", "int"),
      Q("creatinine", "Creatinine", "float", "µmol/L"), Q("urine_24h", "Urine output, last 24 h", "float", "mL", required=False),
      Q("previous_sofa", "Yesterday's SOFA", "int", required=False, help="To show the trend."),
      basis="SOFA (Vincent et al., Intensive Care Med 1996)", vitals={"gcs": "gcs"})
def sofa(a: dict) -> dict:
    pf, plt, bili, gcs, cr = (_num(a.get(k), lab) for k, lab in
                             (("pf_ratio", "PaO2/FiO2"), ("platelets", "Platelets"), ("bilirubin", "Bilirubin"), ("gcs", "GCS"), ("creatinine", "Creatinine")))
    vent = bool(a.get("ventilated"))
    resp = 0 if pf >= 400 else 1 if pf >= 300 else 2 if pf >= 200 or not vent else 3 if pf >= 100 else 4
    coag = 0 if plt >= 150 else 1 if plt >= 100 else 2 if plt >= 50 else 3 if plt >= 20 else 4
    liver = 0 if bili < 20 else 1 if bili <= 32 else 2 if bili <= 101 else 3 if bili <= 204 else 4
    cv = int(a.get("cardio") or 0)
    cns = 0 if gcs >= 15 else 1 if gcs >= 13 else 2 if gcs >= 10 else 3 if gcs >= 6 else 4
    renal = 0 if cr < 110 else 1 if cr <= 170 else 2 if cr <= 299 else 3 if cr <= 440 else 4
    uo = a.get("urine_24h")
    if uo not in (None, ""):
        uo = float(uo)
        renal = max(renal, 4 if uo < 200 else 3 if uo < 500 else 0)
    parts = [("Respiration", resp), ("Coagulation", coag), ("Liver", liver), ("Cardiovascular", cv), ("Nervous system", cns), ("Renal", renal)]
    total = sum(p for _, p in parts)
    prev = a.get("previous_sofa")
    trend = ""
    flags = [f"{n} failing (score {p})" for n, p in parts if p >= 3]
    if prev not in (None, ""):
        d = total - int(prev)
        trend = f" {'Up' if d > 0 else 'Down' if d < 0 else 'No change'} {abs(d)} from yesterday." if d else " No change from yesterday."
        if d >= 2:
            flags.insert(0, "Rise of 2 or more: acute organ dysfunction is getting worse")
    tone = "critical" if total >= 10 else "warn" if total >= 6 else "info" if total >= 2 else "ok"
    band = "Severe organ dysfunction" if total >= 10 else "Moderate organ dysfunction" if total >= 6 else "Organ dysfunction present" if total >= 2 else "Minimal"
    return res(total, band, tone, f"SOFA {total} of 24.{trend}", [(n, f"{p}") for n, p in parts], flags,
               ["Discuss the failing systems on the ward round"] if flags else [])


@calc("assist.wean_readiness", "Ventilator weaning readiness", "icu",
      "Rapid shallow breathing index and the usual readiness checks before a spontaneous breathing trial.",
      Q("rr", "Spontaneous respiratory rate", "int", "/min"), Q("tidal_volume", "Spontaneous tidal volume", "float", "mL"),
      Q("pf_ratio", "PaO2/FiO2", "float", "mmHg"), Q("peep", "PEEP", "float", "cmH2O"), Q("fio2", "FiO2", "float", "%"),
      Q("rass", "RASS", "int", help="−5 to +4"), *yes(("stable_circulation", "Stable circulation, no or low-dose vasopressor"),
                                                      ("good_cough", "Good cough, manageable secretions")),
      basis="RSBI (Yang & Tobin, NEJM 1991); readiness criteria as in ACCP/ATS weaning guidance", approver="intensivist")
def wean(a: dict) -> dict:
    rr, vt = _num(a.get("rr"), "Respiratory rate"), _num(a.get("tidal_volume"), "Tidal volume")
    if vt <= 0:
        raise ValueError("Tidal volume must be above 0.")
    rsbi = round(rr / (vt / 1000), 1)
    pf, peep, fio2, rass = (_num(a.get(k), k) for k in ("pf_ratio", "peep", "fio2", "rass"))
    checks = [("RSBI below 105", rsbi < 105, f"{rsbi}"), ("PaO2/FiO2 above 150", pf > 150, f"{pf:g}"), ("PEEP 8 or less", peep <= 8, f"{peep:g}"),
              ("FiO2 40% or less", fio2 <= 40, f"{fio2:g}%"), ("Awake and calm (RASS −1 to +1)", -1 <= rass <= 1, f"{rass:+g}"),
              ("Stable circulation", bool(a.get("stable_circulation")), ""), ("Good cough", bool(a.get("good_cough")), "")]
    failed = [c for c in checks if not c[1]]
    ok = not failed
    return res(rsbi, "Looks ready for a breathing trial" if ok else f"Not yet: {len(failed)} check{'s' if len(failed) > 1 else ''} not met",
               "ok" if ok else "warn", f"RSBI {rsbi} breaths/min/L." + (" All readiness checks met." if ok else ""),
               [(f"{n}{' (' + v + ')' if v else ''}", "met" if m else "not met") for n, m, v in checks], [f"Not met: {c[0]}" for c in failed],
               ["The intensivist decides whether to start a spontaneous breathing trial"] if ok else ["Reassess at the next ward round"])


@calc("assist.fluid_balance", "Fluid and electrolyte balance", "icu",
      "Net and running fluid balance, urine output per kg per hour, and electrolytes outside range.",
      Q("iv_in", "IV fluids and drugs in", "float", "mL"), Q("enteral_in", "Oral and enteral in", "float", "mL", required=False),
      Q("urine_out", "Urine out", "float", "mL"), Q("other_out", "Drains, NG, stool and other out", "float", "mL", required=False),
      Q("hours", "Over how many hours", "float", "h"), Q("weight_kg", "Weight", "float", "kg", required=False),
      Q("previous_balance", "Running balance before this period", "float", "mL", required=False),
      Q("sodium", "Sodium", "float", "mmol/L", required=False), Q("potassium", "Potassium", "float", "mmol/L", required=False),
      Q("magnesium", "Magnesium", "float", "mmol/L", required=False),
      basis="Charted intake and output; adult reference ranges Na 135–145, K 3.5–5.0, Mg 0.7–1.0 mmol/L")
def fluids(a: dict) -> dict:
    f = lambda k: float(a.get(k) or 0)  # noqa: E731
    h = _num(a.get("hours"), "Hours")
    if h <= 0:
        raise ValueError("Hours must be above 0.")
    inn, out = f("iv_in") + f("enteral_in"), f("urine_out") + f("other_out")
    net = inn - out
    running = net + f("previous_balance")
    flags, rows = [], [("In", f"{inn:,.0f} mL"), ("Out", f"{out:,.0f} mL"), ("Net this period", f"{net:+,.0f} mL"), ("Running balance", f"{running:+,.0f} mL")]
    if a.get("weight_kg"):
        uo = f("urine_out") / f("weight_kg") / h
        rows.append(("Urine output", f"{uo:.2f} mL/kg/h"))
        if uo < 0.5:
            flags.append(f"Urine output {uo:.2f} mL/kg/h is below 0.5 (oliguria)")
    for k, lo, hi, crit_lo, crit_hi, lab in (("sodium", 135, 145, 125, 155, "Sodium"), ("potassium", 3.5, 5.0, 3.0, 6.0, "Potassium"),
                                             ("magnesium", 0.7, 1.0, 0.5, 2.0, "Magnesium")):
        if a.get(k) in (None, ""):
            continue
        v = float(a[k])
        rows.append((lab, f"{v:g} mmol/L"))
        if v < lo or v > hi:
            sev = "critically " if v < crit_lo or v > crit_hi else ""
            flags.append(f"{lab} {v:g} is {sev}{'low' if v < lo else 'high'}")
    tone = "critical" if any("critically" in x for x in flags) else "warn" if flags or abs(running) > 3000 else "ok"
    if abs(running) > 3000:
        flags.append(f"Running balance {running:+,.0f} mL: discuss fluid strategy")
    return res(round(net), f"{net:+,.0f} mL", tone, f"Net {net:+,.0f} mL over {h:g} h; running {running:+,.0f} mL.", rows, flags,
               ["Any correction is prescribed by a doctor"] if flags else [])


RASS = tuple((str(v), lab) for v, lab in ((4, "+4 Combative"), (3, "+3 Very agitated"), (2, "+2 Agitated"), (1, "+1 Restless"),
                                          (0, "0 Alert and calm"), (-1, "−1 Drowsy"), (-2, "−2 Light sedation"), (-3, "−3 Moderate sedation"),
                                          (-4, "−4 Deep sedation"), (-5, "−5 Unrousable")))


@calc("assist.sedation_delirium", "Sedation and delirium check", "icu",
      "RASS and CAM-ICU at the bedside, filed as a note, with a prompt for a sedation hold.",
      Q("rass", "RASS", "choice", options=RASS), Q("target_rass", "Target RASS", "choice", options=RASS, required=False),
      *yes(("acute_change", "1. Acute change or fluctuating mental status"), ("inattention", "2. Inattention (2 or more errors on letters test)"),
           ("altered_loc", "3. Altered level of consciousness (RASS not 0)"), ("disorganised", "4. Disorganised thinking")),
      Q("sedative_infusion", "On a sedative infusion", "bool", required=False),
      basis="RASS (Sessler 2002); CAM-ICU (Ely 2001)", record=True)
def sedation(a: dict) -> dict:
    rass = int(a.get("rass") or 0)
    if rass <= -4:
        return res(rass, "Too sedated to assess delirium", "warn", f"RASS {rass:+d}. CAM-ICU cannot be assessed at −4 or −5.", [("RASS", f"{rass:+d}")],
                   ["Deeply sedated"], ["Ask whether today's sedation hold is appropriate"])
    cam = bool(a.get("acute_change")) and bool(a.get("inattention")) and (bool(a.get("altered_loc")) or rass != 0 or bool(a.get("disorganised")))
    target = a.get("target_rass")
    flags, acts = [], []
    if cam:
        flags.append("CAM-ICU positive: delirium present")
        acts += ["Look for causes (drugs, infection, metabolic, withdrawal, pain)", "Non-drug measures: orientation, sleep, early mobility"]
    if target not in (None, "") and rass < int(target):
        flags.append(f"Deeper than target ({rass:+d} vs {int(target):+d})")
    if a.get("sedative_infusion") and rass < 0:
        acts.append("Prompt: is a daily sedation hold appropriate today? The doctor decides")
    return res(rass, "CAM-ICU positive" if cam else "CAM-ICU negative", "warn" if cam or flags else "ok",
               f"RASS {rass:+d}; CAM-ICU {'positive' if cam else 'negative'}.",
               [("RASS", f"{rass:+d}"), ("Feature 1 acute change", "yes" if a.get("acute_change") else "no"),
                ("Feature 2 inattention", "yes" if a.get("inattention") else "no"),
                ("Feature 3 altered consciousness", "yes" if (a.get("altered_loc") or rass != 0) else "no"),
                ("Feature 4 disorganised thinking", "yes" if a.get("disorganised") else "no")], flags, acts)


# ================================================================ nursing risk
@calc("assist.braden", "Pressure injury risk (Braden)", "ward", "Braden scale with a turning schedule prompt.",
      Q("sensory", "Sensory perception", "choice", options=(("1", "1 Completely limited"), ("2", "2 Very limited"), ("3", "3 Slightly limited"), ("4", "4 No impairment"))),
      Q("moisture", "Moisture", "choice", options=(("1", "1 Constantly moist"), ("2", "2 Very moist"), ("3", "3 Occasionally moist"), ("4", "4 Rarely moist"))),
      Q("activity", "Activity", "choice", options=(("1", "1 Bedfast"), ("2", "2 Chairfast"), ("3", "3 Walks occasionally"), ("4", "4 Walks frequently"))),
      Q("mobility", "Mobility", "choice", options=(("1", "1 Completely immobile"), ("2", "2 Very limited"), ("3", "3 Slightly limited"), ("4", "4 No limitation"))),
      Q("nutrition", "Nutrition", "choice", options=(("1", "1 Very poor"), ("2", "2 Probably inadequate"), ("3", "3 Adequate"), ("4", "4 Excellent"))),
      Q("friction", "Friction and shear", "choice", options=(("1", "1 Problem"), ("2", "2 Potential problem"), ("3", "3 No apparent problem"))),
      basis="Braden Scale (Bergstrom et al., 1987)", record=True)
def braden(a: dict) -> dict:
    keys = ("sensory", "moisture", "activity", "mobility", "nutrition", "friction")
    for k in keys:
        if a.get(k) in (None, ""):
            raise ValueError(f"Choose {k}.")
    total = sum(int(a[k]) for k in keys)
    band, tone, turn = _band(total, [(9, ("Very high risk", "critical", "2-hourly")), (12, ("High risk", "critical", "2-hourly")),
                                     (14, ("Moderate risk", "warn", "2–3-hourly")), (18, ("Mild risk", "info", "3–4-hourly"))],
                             ("No significant risk", "ok", None))
    acts = [f"Reposition {turn}, pressure-redistributing surface", "Check heels and sacrum every shift"] if turn else ["Reassess if condition changes"]
    if int(a["nutrition"]) <= 2:
        acts.append("Refer to the dietitian")
    if int(a["moisture"]) <= 2:
        acts.append("Barrier cream and continence care")
    return res(total, band, tone, f"Braden {total}: {band.lower()}.", [(k.capitalize(), a[k]) for k in keys], [], acts)


@calc("assist.falls_aggression", "Falls and aggression risk", "ed",
      "Morse Fall Scale and the Brøset Violence Checklist in one bedside check.",
      Q("fall_history", "Fallen in the last 3 months", "bool", required=False), Q("secondary_dx", "More than one diagnosis", "bool", required=False),
      Q("aid", "Walking aid", "choice", options=(("0", "None, bed rest or nurse assists"), ("15", "Crutches, cane or walker"), ("30", "Holds on to furniture"))),
      Q("iv", "IV line or heparin lock", "bool", required=False),
      Q("gait", "Gait", "choice", options=(("0", "Normal, bed rest or wheelchair"), ("10", "Weak"), ("20", "Impaired"))),
      Q("forgets_limits", "Overestimates or forgets own limits", "bool", required=False),
      *yes(("confused", "Brøset: confused"), ("irritable", "Brøset: irritable"), ("boisterous", "Brøset: boisterous"),
           ("verbal_threats", "Brøset: verbal threats"), ("physical_threats", "Brøset: physical threats"), ("attacks_objects", "Brøset: attacking objects")),
      basis="Morse Fall Scale (Morse 1989); Brøset Violence Checklist (Almvik 2000)")
def falls(a: dict) -> dict:
    morse = (25 if a.get("fall_history") else 0) + (15 if a.get("secondary_dx") else 0) + int(a.get("aid") or 0) + (20 if a.get("iv") else 0) \
        + int(a.get("gait") or 0) + (15 if a.get("forgets_limits") else 0)
    fband = "High" if morse >= 45 else "Moderate" if morse >= 25 else "Low"
    bv = sum(bool(a.get(k)) for k in ("confused", "irritable", "boisterous", "verbal_threats", "physical_threats", "attacks_objects"))
    vband = "High" if bv > 2 else "Moderate" if bv >= 1 else "Low"
    acts = []
    if fband != "Low":
        acts += ["Bed low, brakes on, call bell in reach, non-slip footwear"] + (["Falls sensor or close observation"] if fband == "High" else [])
    if vband == "Moderate":
        acts.append("Preventive measures: calm space, reduce triggers, tell the nurse in charge")
    if vband == "High":
        acts.append("Plan to manage aggression now; call security support if needed")
    tone = "critical" if "High" in (fband, vband) else "warn" if "Moderate" in (fband, vband) else "ok"
    return res(morse, f"Falls {fband.lower()} · aggression {vband.lower()}", tone, f"Morse {morse} ({fband.lower()} falls risk); Brøset {bv} ({vband.lower()}).",
               [("Morse Fall Scale", morse), ("Brøset Violence Checklist", bv)], [], acts or ["Reassess each shift"])


@calc("assist.apgar", "Apgar score", "obgyn", "Newborn Apgar score, filed as a note for the midwife to sign.",
      *(Q(k, lab, "choice", options=opts) for k, lab, opts in (
          ("appearance", "Appearance (colour)", (("0", "0 Blue or pale all over"), ("1", "1 Blue hands and feet"), ("2", "2 Pink all over"))),
          ("pulse", "Pulse", (("0", "0 Absent"), ("1", "1 Below 100"), ("2", "2 100 or more"))),
          ("grimace", "Grimace (reflex irritability)", (("0", "0 No response"), ("1", "1 Grimace"), ("2", "2 Cry or active withdrawal"))),
          ("activity", "Activity (muscle tone)", (("0", "0 Limp"), ("1", "1 Some flexion"), ("2", "2 Active movement"))),
          ("respiration", "Respiration", (("0", "0 Absent"), ("1", "1 Weak or irregular"), ("2", "2 Strong cry"))))),
      Q("minute", "Minute of life", "choice", options=(("1", "1 minute"), ("5", "5 minutes"), ("10", "10 minutes"))),
      basis="Apgar (1953); AAP/ACOG interpretation", record=True)
def apgar(a: dict) -> dict:
    keys = ("appearance", "pulse", "grimace", "activity", "respiration")
    total = sum(int(a.get(k) or 0) for k in keys)
    band, tone = ("Reassuring", "ok") if total >= 7 else ("Moderately abnormal", "warn") if total >= 4 else ("Low", "critical")
    acts = [] if total >= 7 else ["Neonatal resuscitation team per local protocol", "Repeat score every 5 minutes until 7 or more (up to 20 min)"]
    return res(total, band, tone, f"Apgar {total} at {a.get('minute') or '?'} minute(s): {band.lower()}.", [(k.capitalize(), a.get(k) or 0) for k in keys], [], acts)


# ================================================================ obstetrics and midwifery
@calc("assist.ctg_features", "CTG classification from features", "obgyn",
      "Classify an intrapartum CTG from the features you read off the trace.",
      Q("baseline", "Baseline fetal heart rate", "int", "bpm"),
      Q("variability", "Baseline variability", "choice", options=(("normal", "5–25 bpm"), ("reduced_short", "Below 5 for 30–50 min, or above 25 for 15–25 min"),
                                                                  ("reduced_long", "Below 5 for over 50 min, above 25 for over 25 min, or sinusoidal"))),
      Q("decelerations", "Decelerations", "choice", options=(
          ("none", "None or early"), ("variable_ok", "Variable, no concerning features, under 90 min"),
          ("variable_concern", "Variable with concerning features, or repetitive for over 30 min"), ("late_short", "Late, repetitive under 30 min"),
          ("late_long", "Late, repetitive over 30 min, or variable with concerning features over 30 min"), ("prolonged", "Single prolonged over 3 min"))),
      Q("accelerations", "Accelerations present", "bool", required=False),
      basis="NICE intrapartum care, CTG feature table (2017 update)", approver="obstetrician")
def ctg(a: dict) -> dict:
    bl = _num(a.get("baseline"), "Baseline")
    b = "reassuring" if 110 <= bl <= 160 else "non-reassuring" if 100 <= bl <= 180 else "abnormal"
    v = {"normal": "reassuring", "reduced_short": "non-reassuring", "reduced_long": "abnormal"}[a.get("variability") or "normal"]
    d = {"none": "reassuring", "variable_ok": "reassuring", "variable_concern": "non-reassuring", "late_short": "non-reassuring",
         "late_long": "abnormal", "prolonged": "abnormal"}[a.get("decelerations") or "none"]
    feats = [("Baseline", f"{bl:g} bpm", b), ("Variability", a.get("variability"), v), ("Decelerations", a.get("decelerations"), d)]
    nr, ab = sum(f[2] == "non-reassuring" for f in feats), sum(f[2] == "abnormal" for f in feats)
    if ab or nr >= 2:
        cat, tone = "Pathological", "critical"
        acts = ["Obstetric review now; correct reversible causes", "Consider fetal blood sampling or expedite birth, per the obstetrician"]
    elif nr == 1:
        cat, tone = "Suspicious", "warn"
        acts = ["Correct reversible causes (position, hypotension, uterine overactivity)", "Inform the obstetrician; increase review frequency"]
    else:
        cat, tone, acts = "Normal", "ok", ["Continue usual care"]
    flags = ["Prolonged deceleration over 3 minutes: urgent obstetric review"] if a.get("decelerations") == "prolonged" else []
    if a.get("accelerations"):
        feats.append(("Accelerations", "present", "reassuring (generally a sign the baby is healthy)"))
    return res(None, cat, tone, f"CTG {cat.lower()}.", [(f"{n} ({val})", c) for n, val, c in feats], flags, acts)


@calc("assist.partogram", "Labour progress check", "obgyn",
      "Cervical dilatation rate against the 1 cm per hour alert line, contractions and fetal heart.",
      Q("first_cm", "Earlier dilatation", "float", "cm"), Q("now_cm", "Dilatation now", "float", "cm"),
      Q("hours_between", "Hours between the two checks", "float", "h"),
      Q("contractions", "Contractions per 10 minutes", "int"), Q("fhr", "Fetal heart rate", "int", "bpm"),
      Q("nulliparous", "First baby", "bool", required=False),
      basis="WHO partograph alert line (1 cm/h); NICE delay in first stage: under 2 cm in 4 hours")
def partogram(a: dict) -> dict:
    c1, c2, h = _num(a.get("first_cm"), "Earlier dilatation"), _num(a.get("now_cm"), "Dilatation now"), _num(a.get("hours_between"), "Hours")
    if h <= 0:
        raise ValueError("Hours must be above 0.")
    rate = round((c2 - c1) / h, 2)
    con, fhr = _num(a.get("contractions"), "Contractions"), _num(a.get("fhr"), "Fetal heart rate")
    flags = []
    if c2 >= 4 and rate < 1:
        flags.append(f"Progress {rate} cm/h: slower than the 1 cm/h alert line")
    if h >= 4 and (c2 - c1) < 2:
        flags.append("Under 2 cm in 4 hours: suspected delay in the first stage")
    if con > 5:
        flags.append(f"{con:g} contractions in 10 minutes: tachysystole")
    if fhr < 110 or fhr > 160:
        flags.append(f"Fetal heart {fhr:g} bpm is outside 110–160")
    tone = "critical" if any("Fetal" in f or "tachysystole" in f for f in flags) else "warn" if flags else "ok"
    return res(rate, "On track" if not flags else "Deviation", tone, f"{rate} cm per hour over {h:g} h.",
               [("Dilatation", f"{c1:g} → {c2:g} cm"), ("Contractions", f"{con:g}/10 min"), ("Fetal heart", f"{fhr:g} bpm")], flags,
               ["Inform the obstetrician", "Write a partogram entry"] if flags else ["Next vaginal examination in 4 hours, or sooner if indicated"])


@calc("assist.pph_risk", "Postpartum haemorrhage risk and bundle", "obgyn",
      "Admission PPH risk level and the preparation checklist that goes with it.",
      *yes(("prior_cs", "Previous caesarean or uterine surgery"), ("multiple", "Multiple pregnancy"), ("grand_multip", "More than 4 previous births"),
           ("prior_pph", "Previous PPH"), ("fibroids", "Large fibroids"), ("chorio", "Chorioamnionitis"), ("macrosomia", "Estimated fetal weight over 4 kg"),
           ("bmi40", "BMI over 40"), ("previa", "Placenta praevia or low-lying"), ("accreta", "Suspected accreta spectrum"),
           ("low_platelets", "Platelets below 100"), ("bleeding", "Active bleeding on admission"), ("coagulopathy", "Known coagulopathy")),
      basis="AWHONN PPH admission risk assessment; uterotonic order per WHO PPH recommendations (2023)", approver="obstetrician")
def pph(a: dict) -> dict:
    med = [k for k in ("prior_cs", "multiple", "grand_multip", "prior_pph", "fibroids", "chorio", "macrosomia", "bmi40") if a.get(k)]
    high = [k for k in ("previa", "accreta", "low_platelets", "bleeding", "coagulopathy") if a.get(k)]
    level = "High" if high or len(med) >= 2 else "Medium" if med else "Low"
    acts = {"Low": ["Group and screen (hold clot)", "Active management of the third stage"],
            "Medium": ["Group and screen", "IV access", "Active management of the third stage", "Quantify blood loss"],
            "High": ["Crossmatch 2 units", "Two large-bore IV lines", "Senior obstetrician and anaesthetist aware",
                     "Quantify blood loss", "Massive transfusion protocol known to the team"]}[level]
    acts.append("If PPH happens, uterotonics in order: oxytocin; ergometrine unless hypertensive; carboprost unless asthmatic; misoprostol; "
                "tranexamic acid 1 g IV within 3 hours. The doctor prescribes.")
    tone = {"Low": "ok", "Medium": "warn", "High": "critical"}[level]
    return res(len(med) + 2 * len(high), f"{level} risk", tone, f"{level} PPH risk.",
               [("Medium-risk factors", len(med)), ("High-risk factors", len(high))], [k.replace("_", " ") for k in high + med], acts)


@calc("assist.pe_gdm_risk", "Pre-eclampsia and gestational diabetes risk", "obgyn",
      "NICE risk factors for pre-eclampsia (aspirin advice) and gestational diabetes (glucose test advice).",
      *yes(("htn_prev", "Hypertensive disease in a previous pregnancy"), ("ckd", "Chronic kidney disease"), ("autoimmune", "SLE or antiphospholipid syndrome"),
           ("diabetes", "Type 1 or 2 diabetes"), ("chronic_htn", "Chronic hypertension"), ("nullip", "First pregnancy"), ("age40", "Age 40 or over"),
           ("interval10", "Over 10 years since last pregnancy"), ("bmi35", "BMI 35 or more at booking"), ("fh_pe", "Family history of pre-eclampsia"),
           ("multiple", "Multiple pregnancy"), ("bmi30", "BMI over 30"), ("macrosomic", "Previous baby 4.5 kg or more"), ("prior_gdm", "Previous gestational diabetes"),
           ("fh_dm", "First-degree relative with diabetes"), ("high_prev_eth", "Family origin with high diabetes prevalence")),
      basis="NICE NG133 (hypertension in pregnancy) and NG3 (diabetes in pregnancy)", approver="obstetrician")
def pe_gdm(a: dict) -> dict:
    hi = [k for k in ("htn_prev", "ckd", "autoimmune", "diabetes", "chronic_htn") if a.get(k)]
    mod = [k for k in ("nullip", "age40", "interval10", "bmi35", "fh_pe", "multiple") if a.get(k)]
    gdm = [k for k in ("bmi30", "macrosomic", "prior_gdm", "fh_dm", "high_prev_eth") if a.get(k)]
    pe_high = bool(hi) or len(mod) >= 2
    acts = []
    if pe_high:
        acts.append("Pre-eclampsia: meets the NICE threshold for aspirin 75–150 mg nightly from 12 weeks to birth (the obstetrician prescribes)")
    if gdm and not a.get("diabetes"):
        acts.append("Gestational diabetes: offer a 75 g OGTT at 24–28 weeks" + (" and early self-monitoring (previous GDM)" if a.get("prior_gdm") else ""))
    tone = "warn" if pe_high or gdm else "ok"
    return res(None, ("Pre-eclampsia risk raised" if pe_high else "Pre-eclampsia risk not raised") + (" · GDM risk factors present" if gdm else ""),
               tone, f"{len(hi)} high and {len(mod)} moderate pre-eclampsia factors; {len(gdm)} diabetes factors.",
               [("High pre-eclampsia factors", len(hi)), ("Moderate pre-eclampsia factors", len(mod)), ("Diabetes risk factors", len(gdm))], [], acts or ["Routine antenatal care"])


# ================================================================ paediatrics
@calc("assist.paeds_dehydration", "Dehydration severity and rehydration plan", "paediatrics",
      "WHO dehydration signs, with the matching plan A, B or C volumes for this child's weight.",
      Q("weight_kg", "Weight now", "float", "kg"), Q("age_months", "Age", "int", "months"),
      Q("usual_weight_kg", "Weight before the illness", "float", "kg", required=False),
      *yes(("lethargic", "Lethargic or unconscious"), ("restless", "Restless or irritable"), ("sunken_eyes", "Sunken eyes"),
           ("drinks_poorly", "Not able to drink or drinks poorly"), ("thirsty", "Drinks eagerly, thirsty"),
           ("pinch_very_slow", "Skin pinch goes back very slowly (2 s or more)"), ("pinch_slow", "Skin pinch goes back slowly")),
      basis="WHO IMCI dehydration classification and treatment plans A, B and C", approver="paediatrician")
def dehydration(a: dict) -> dict:
    w, age = _num(a.get("weight_kg"), "Weight"), _num(a.get("age_months"), "Age")
    severe = sum(bool(a.get(k)) for k in ("lethargic", "sunken_eyes", "drinks_poorly", "pinch_very_slow"))
    some = sum(bool(a.get(k)) for k in ("restless", "sunken_eyes", "thirsty", "pinch_slow"))
    rows = []
    if a.get("usual_weight_kg"):
        loss = (float(a["usual_weight_kg"]) - w) / float(a["usual_weight_kg"]) * 100
        rows.append(("Weight loss", f"{loss:.1f}%"))
    if severe >= 2:
        if age < 12:
            plan = f"Plan C: IV Ringer's lactate 100 mL/kg = {100 * w:.0f} mL; 30 mL/kg ({30 * w:.0f} mL) in 1 hour, then 70 mL/kg ({70 * w:.0f} mL) in 5 hours"
        else:
            plan = f"Plan C: IV Ringer's lactate 100 mL/kg = {100 * w:.0f} mL; 30 mL/kg ({30 * w:.0f} mL) in 30 minutes, then 70 mL/kg ({70 * w:.0f} mL) in 2½ hours"
        return res(severe, "Severe dehydration", "critical", "Two or more signs of severe dehydration.", rows, ["Severe dehydration"],
                   [plan, "Reassess every 15–30 minutes", "The paediatrician prescribes"])
    if some >= 2:
        return res(some, "Some dehydration", "warn", "Two or more signs of some dehydration.", rows, [],
                   [f"Plan B: ORS 75 mL/kg over 4 hours = {75 * w:.0f} mL", "Reassess after 4 hours", "The paediatrician prescribes"])
    extra = 50 if age < 24 else 100
    return res(some, "No visible dehydration", "ok", "Not enough signs to classify as dehydrated.", rows, [],
               [f"Plan A: extra fluid at home, ORS about {extra}–{extra * 2} mL after each loose stool", "Zinc for 10–14 days if diarrhoea", "Return if any danger sign"])


@calc("assist.paeds_fluids", "Maintenance fluids (Holliday–Segar)", "paediatrics", "Hourly and daily maintenance fluid volume from weight.",
      Q("weight_kg", "Weight", "float", "kg"), basis="Holliday and Segar 4-2-1 rule (Pediatrics 1957)", patient=False)
def maintenance(a: dict) -> dict:
    w = _num(a.get("weight_kg"), "Weight")
    if w <= 0:
        raise ValueError("Weight must be above 0.")
    hourly = 4 * min(w, 10) + 2 * max(0, min(w, 20) - 10) + 1 * max(0, w - 20)
    daily = 100 * min(w, 10) + 50 * max(0, min(w, 20) - 10) + 20 * max(0, w - 20)
    return res(round(hourly, 1), f"{hourly:.0f} mL/h", "info", f"{hourly:.0f} mL per hour, {daily:.0f} mL per day.",
               [("First 10 kg", "4 mL/kg/h"), ("Next 10 kg", "2 mL/kg/h"), ("Each kg above 20", "1 mL/kg/h")],
               ["Many units now give isotonic fluid and restrict to two-thirds in acutely unwell children"],
               ["The doctor prescribes the fluid and the rate"])


NICE_PHOTO = [(0, 100), (6, 125), (12, 150), (18, 175), (24, 200), (96, 350)]
NICE_EXCHANGE = [(0, 100), (42, 450)]


def _interp(points, x):
    if x >= points[-1][0]:
        return points[-1][1]
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if x0 <= x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return points[0][1]


@calc("assist.neonatal_jaundice", "Neonatal jaundice threshold", "paediatrics",
      "Plots a bilirubin against the NICE treatment threshold for a baby of 38 weeks or more.",
      Q("age_hours", "Age", "float", "hours"), Q("bilirubin", "Total serum bilirubin", "float", "µmol/L"),
      Q("gestation_weeks", "Gestation at birth", "int", "weeks"),
      basis="NICE CG98 treatment threshold table, 38 weeks or more (interpolated between table points)", approver="paediatrician")
def jaundice(a: dict) -> dict:
    h, sbr, ga = _num(a.get("age_hours"), "Age"), _num(a.get("bilirubin"), "Bilirubin"), _num(a.get("gestation_weeks"), "Gestation")
    if ga < 38:
        return res(None, "Use the gestation-specific chart", "warn", "This tool covers 38 weeks or more only.", [], [f"Born at {ga:g} weeks"],
                   ["Plot on the NICE chart for this gestation"])
    photo = _interp(NICE_PHOTO, h)
    # Exchange line: 100 at birth rising 50 every 6 hours to 450 at 42 hours.
    exch = min(450, 100 + 50 * h / 6)
    rows = [("Phototherapy threshold", f"{photo:.0f} µmol/L"), ("Exchange threshold", f"{exch:.0f} µmol/L"), ("Bilirubin", f"{sbr:g} µmol/L")]
    if h < 24:
        flag = ["Visible jaundice under 24 hours: urgent medical review"]
    else:
        flag = []
    if sbr >= exch:
        return res(sbr, "At or above the exchange threshold", "critical", "Bilirubin at or above the exchange transfusion line.", rows,
                   flag + ["Exchange threshold reached"], ["Intensified phototherapy now and prepare for exchange transfusion, per the paediatrician"])
    if sbr >= photo:
        return res(sbr, "Above the phototherapy threshold", "warn", f"{sbr - photo:.0f} µmol/L above the phototherapy line.", rows, flag,
                   ["Start phototherapy, per the paediatrician", "Repeat bilirubin 4–6 hours after starting"])
    gap = photo - sbr
    return res(sbr, "Below the phototherapy threshold", "ok" if gap > 50 else "info", f"{gap:.0f} µmol/L below the phototherapy line.", rows, flag,
               ["Repeat within 6–12 hours if within 50 µmol/L of the line"] if gap <= 50 else ["Routine care"])


MILESTONES = (("smile", "Social smile", 2), ("head", "Holds head steady", 4), ("sit", "Sits without support", 9), ("babble", "Babbles", 9),
              ("walk", "Walks alone", 18), ("words", "Says single words", 18), ("phrases", "Two-word phrases", 30))


@calc("assist.milestones", "Developmental red flags", "paediatrics",
      "Milestones not reached by the age most children have them, and any loss of skills.",
      Q("age_months", "Age (corrected if premature)", "int", "months"),
      *yes(*((k, f"{lab} (expected by {m} mo)") for k, lab, m in MILESTONES)), Q("regression", "Lost a skill they had", "bool", required=False),
      basis="Red-flag ages adapted from the UK Healthy Child Programme and CDC 'Learn the signs' (2022)", approver="paediatrician")
def milestones(a: dict) -> dict:
    age = _num(a.get("age_months"), "Age")
    missed = [f"{lab} not yet at {age:g} months (expected by {m})" for k, lab, m in MILESTONES if age >= m and not a.get(k)]
    if a.get("regression"):
        missed.insert(0, "Loss of skills at any age")
    tone = "critical" if a.get("regression") else "warn" if missed else "ok"
    return res(len(missed), "Red flags present" if missed else "No red flags for age", tone,
               f"{len(missed)} red flag{'s' if len(missed) != 1 else ''}.", [(lab, "yes" if a.get(k) else "no") for k, lab, m in MILESTONES if age >= m],
               missed, ["Refer for a developmental assessment"] + (["Hearing test if speech is delayed"] if any("words" in x or "phrases" in x for x in missed) else [])
               if missed else ["Routine surveillance"])


# ================================================================ anaesthesia
def _body(w: float, h: float, sex: str) -> dict:
    bmi = w / (h / 100) ** 2
    ibw = (50 if sex == "M" else 45.5) + 0.9 * (h - 152.4)
    lbw = 9270 * w / ((6680 + 216 * bmi) if sex == "M" else (8780 + 244 * bmi))
    return {"bmi": bmi, "ibw": max(ibw, 1), "lbw": lbw}


SEX = (("M", "Male"), ("F", "Female"))


@calc("assist.airway_risk", "ASA and airway risk", "anaesthesia", "Structured pre-op airway check with difficult-airway predictors.",
      Q("asa", "ASA grade (your assessment)", "choice", options=tuple((s, f"ASA {s}") for s in ("I", "II", "III", "IV", "V"))),
      Q("emergency", "Emergency case (E)", "bool", required=False),
      Q("mallampati", "Mallampati class", "choice", options=(("1", "Class 1"), ("2", "Class 2"), ("3", "Class 3"), ("4", "Class 4"))),
      Q("mouth_opening", "Mouth opening", "float", "cm"), Q("thyromental", "Thyromental distance", "float", "cm"),
      Q("bmi", "BMI", "float", "kg/m²"),
      *yes(("neck_limited", "Limited neck movement"), ("osa", "Known or suspected sleep apnoea"), ("prior_difficult", "Previous difficult airway"),
           ("beard", "Beard or facial features that hinder mask seal"), ("edentulous", "No teeth"), ("prominent_incisors", "Prominent upper incisors")),
      basis="Predictors from DAS 2015 guidance and the LEMON/MOANS mnemonics", approver="anaesthetist")
def airway(a: dict) -> dict:
    mp, mo, tmd, bmi = int(a.get("mallampati") or 1), _num(a.get("mouth_opening"), "Mouth opening"), _num(a.get("thyromental"), "Thyromental distance"), _num(a.get("bmi"), "BMI")
    intub = [x for x, on in (("Mallampati 3 or 4", mp >= 3), ("Mouth opening under 3 cm", mo < 3), ("Thyromental distance under 6 cm", tmd < 6),
                             ("Limited neck movement", a.get("neck_limited")), ("Previous difficult airway", a.get("prior_difficult")),
                             ("Prominent upper incisors", a.get("prominent_incisors"))) if on]
    mask = [x for x, on in (("BMI 35 or more", bmi >= 35), ("Sleep apnoea", a.get("osa")), ("Beard", a.get("beard")), ("No teeth", a.get("edentulous"))) if on]
    n = len(intub) + len(mask)
    asa = f"ASA {a.get('asa') or '?'}{'E' if a.get('emergency') else ''}"
    if a.get("prior_difficult") or len(intub) >= 2:
        band, tone, acts = "Predicted difficult airway", "critical", ["Plan A–D airway strategy (DAS)", "Video laryngoscope and senior anaesthetist present",
                                                                    "Consider awake tracheal intubation", "Difficult airway trolley in theatre"]
    elif n:
        band, tone, acts = "Some predictors", "warn", ["Video laryngoscope available", "Pre-oxygenate well; consider high-flow nasal oxygen"]
    else:
        band, tone, acts = "No predictors found", "ok", ["Standard airway plan"]
    return res(n, band, tone, f"{asa}. {n} airway predictor{'s' if n != 1 else ''}.", [("ASA", asa), ("Intubation predictors", len(intub)),
                                                                                     ("Mask ventilation predictors", len(mask))], intub + mask, acts)


@calc("assist.induction_doses", "Induction drug dose planner", "anaesthesia",
      "Weight-based dose ranges for common induction, analgesic and relaxant drugs, using the right body weight for each.",
      Q("weight_kg", "Actual weight", "float", "kg"), Q("height_cm", "Height", "float", "cm"), Q("sex", "Sex", "choice", options=SEX),
      Q("age", "Age", "int", "years"), *yes(("rsi", "Rapid sequence induction"), ("unstable", "Haemodynamically unstable")),
      basis="Standard adult ranges (BNF, Miller's Anesthesia); weight scalars per SOBA guidance for obesity", approver="anaesthetist")
def induction(a: dict) -> dict:
    w, h, age = _num(a.get("weight_kg"), "Weight"), _num(a.get("height_cm"), "Height"), _num(a.get("age"), "Age")
    b = _body(w, h, a.get("sex") or "M")
    lbw, ibw = b["lbw"], b["ibw"]
    flags = []
    prop_lo, prop_hi = (1.0, 1.5) if age >= 65 or a.get("unstable") else (1.5, 2.5)
    if age >= 65:
        flags.append("Age 65 or over: lower propofol range used")
    if a.get("unstable"):
        flags.append("Unstable: consider ketamine; titrate slowly")
    roc = (1.0, 1.2) if a.get("rsi") else (0.6, 0.6)
    rows = [
        ("Weights", f"actual {w:g} kg · ideal {ibw:.0f} kg · lean {lbw:.0f} kg · BMI {b['bmi']:.1f}"),
        (f"Propofol {prop_lo}–{prop_hi} mg/kg (lean)", f"{prop_lo * lbw:.0f}–{prop_hi * lbw:.0f} mg"),
        ("Ketamine 1–2 mg/kg (lean)", f"{lbw:.0f}–{2 * lbw:.0f} mg"),
        ("Fentanyl 1–2 µg/kg (lean)", f"{lbw:.0f}–{2 * lbw:.0f} µg"),
        (f"Rocuronium {roc[0]}–{roc[1]} mg/kg (ideal)" if roc[0] != roc[1] else "Rocuronium 0.6 mg/kg (ideal)",
         f"{roc[0] * ibw:.0f}–{roc[1] * ibw:.0f} mg" if roc[0] != roc[1] else f"{0.6 * ibw:.0f} mg"),
        ("Suxamethonium 1–1.5 mg/kg (actual)", f"{w:.0f}–{1.5 * w:.0f} mg"),
        ("Sugammadex 2 / 4 mg/kg (actual)", f"{2 * w:.0f} / {4 * w:.0f} mg"),
    ]
    return res(None, "Dose ranges ready to check", "info", "Ranges only. The anaesthetist chooses and gives every dose.", rows, flags,
               ["Check allergies, suxamethonium contraindications (hyperkalaemia, burns over 24 h, neuromuscular disease)"])


LA = {"lidocaine": ("Lidocaine (plain)", 3, 200), "lidocaine_adr": ("Lidocaine with adrenaline", 7, 500),
      "bupivacaine": ("Bupivacaine", 2, 150), "levobupivacaine": ("Levobupivacaine", 2, 150), "ropivacaine": ("Ropivacaine", 3, 225)}


@calc("assist.block_planner", "Regional block local anaesthetic limit", "anaesthesia",
      "Maximum safe local anaesthetic dose and volume for a block, with the LAST checklist.",
      Q("weight_kg", "Weight", "float", "kg"), Q("drug", "Local anaesthetic", "choice", options=tuple((k, v[0]) for k, v in LA.items())),
      Q("concentration", "Concentration", "float", "%"), Q("block", "Block planned", "text", required=False),
      basis="Conservative maximum doses (BNF; AAGBI/ASRA LAST guidance)", approver="anaesthetist")
def block(a: dict) -> dict:
    w, conc = _num(a.get("weight_kg"), "Weight"), _num(a.get("concentration"), "Concentration")
    name, per_kg, cap = LA[a.get("drug") or "lidocaine"]
    mg = min(per_kg * w, cap)
    ml = mg / (conc * 10) if conc > 0 else 0
    return res(round(mg), f"Up to {mg:.0f} mg ({ml:.0f} mL of {conc:g}%)", "info",
               f"{name}: {per_kg} mg/kg, capped at {cap} mg." + (f" Block: {a['block']}." if a.get("block") else ""),
               [("Maximum dose", f"{mg:.0f} mg"), ("Maximum volume", f"{ml:.1f} mL at {conc:g}%"), ("Limit used", f"{per_kg} mg/kg, cap {cap} mg")],
               ["Reduce in the elderly, frail, cardiac, hepatic disease, or when more than one block"],
               ["Ultrasound guidance; aspirate before and during injection", "20% lipid emulsion in the room: 1.5 mL/kg bolus if toxicity",
                "Monitoring and resuscitation equipment ready"])


@calc("assist.mtp_trigger", "Massive transfusion trigger", "blood_bank",
      "ABC score and shock index to decide whether to activate the massive transfusion protocol.",
      Q("sbp", "Systolic BP", "int", "mmHg"), Q("hr", "Heart rate", "int", "/min"),
      *yes(("penetrating", "Penetrating mechanism"), ("fast_positive", "FAST scan positive")),
      basis="Assessment of Blood Consumption score (Nunez et al., J Trauma 2009); shock index", vitals={"sbp": "sbp", "hr": "hr"})
def mtp(a: dict) -> dict:
    sbp, hr = _num(a.get("sbp"), "Systolic BP"), _num(a.get("hr"), "Heart rate")
    parts = [("Penetrating", bool(a.get("penetrating"))), ("SBP 90 or less", sbp <= 90), ("HR 120 or more", hr >= 120), ("FAST positive", bool(a.get("fast_positive")))]
    abc = sum(v for _, v in parts)
    si = round(hr / sbp, 2) if sbp else None
    fire = abc >= 2
    return res(abc, "Activate MTP" if fire else "Below the trigger", "critical" if fire else "warn" if si and si >= 1 else "ok",
               f"ABC score {abc}; shock index {si}.", [(p, "yes" if v else "no") for p, v in parts] + [("Shock index", si)],
               ["Shock index 1 or more"] if si and si >= 1 else [],
               ["Senior clinician activates the massive transfusion protocol", "Call the blood bank: emergency group O units",
                "Tranexamic acid within 3 hours of injury, per the doctor"] if fire else ["Reassess after each intervention"])


# ================================================================ psychiatry
CIWA = (("nausea", "Nausea and vomiting", 7), ("tremor", "Tremor", 7), ("sweats", "Paroxysmal sweats", 7), ("anxiety", "Anxiety", 7),
        ("agitation", "Agitation", 7), ("tactile", "Tactile disturbances", 7), ("auditory", "Auditory disturbances", 7),
        ("visual", "Visual disturbances", 7), ("headache", "Headache", 7), ("orientation", "Orientation and clouding", 4))


@calc("assist.ciwa", "Alcohol withdrawal (CIWA-Ar)", "psychiatry", "CIWA-Ar score and the protocol band it falls in.",
      *(Q(k, f"{lab} (0–{m})", "int") for k, lab, m in CIWA),
      basis="CIWA-Ar (Sullivan et al., Br J Addict 1989)", approver="psychiatrist")
def ciwa(a: dict) -> dict:
    total = 0
    for k, lab, m in CIWA:
        v = int(_num(a.get(k), lab))
        if not 0 <= v <= m:
            raise ValueError(f"{lab} is 0 to {m}.")
        total += v
    band, tone, acts = ((("Minimal", "ok", ["Supportive care; repeat CIWA every 4–8 hours"]) if total < 10 else
                         ("Mild to moderate", "warn", ["Symptom-triggered treatment per local protocol; repeat CIWA hourly"]) if total <= 15 else
                         ("Severe", "critical", ["Senior review; symptom-triggered treatment per protocol", "Consider a higher level of care"])))
    acts.append("Thiamine before glucose. Drugs and doses are prescribed by the doctor")
    return res(total, band, tone, f"CIWA-Ar {total}: {band.lower()} withdrawal.", [(lab, a.get(k)) for k, lab, _ in CIWA], [], acts)


COWS = (("pulse", "Resting pulse", (0, 1, 2, 4)), ("sweating", "Sweating", (0, 1, 2, 3, 4)), ("restless", "Restlessness", (0, 1, 3, 5)),
        ("pupils", "Pupil size", (0, 1, 2, 5)), ("aches", "Bone or joint aches", (0, 1, 2, 4)), ("rhinorrhoea", "Runny nose or tearing", (0, 1, 2, 4)),
        ("gi", "Gut upset", (0, 1, 2, 3, 5)), ("tremor", "Tremor", (0, 1, 2, 4)), ("yawning", "Yawning", (0, 1, 2, 4)),
        ("anxiety", "Anxiety or irritability", (0, 1, 2, 4)), ("gooseflesh", "Gooseflesh", (0, 3, 5)))


@calc("assist.cows", "Opioid withdrawal (COWS)", "psychiatry", "Clinical Opiate Withdrawal Scale and its severity band.",
      *(Q(k, lab, "choice", options=tuple((str(v), str(v)) for v in vals)) for k, lab, vals in COWS),
      basis="COWS (Wesson & Ling, J Psychoactive Drugs 2003)", approver="psychiatrist")
def cows(a: dict) -> dict:
    total = sum(int(a.get(k) or 0) for k, _, _ in COWS)
    band = "Below withdrawal range" if total < 5 else "Mild" if total <= 12 else "Moderate" if total <= 24 else "Moderately severe" if total <= 36 else "Severe"
    tone = "ok" if total < 5 else "info" if total <= 12 else "warn" if total <= 24 else "critical"
    return res(total, band, tone, f"COWS {total}: {band.lower()}.", [(lab, a.get(k) or 0) for k, lab, _ in COWS], [],
               ["Treatment per local protocol, prescribed by the doctor"] + (["Score suits starting buprenorphine if planned (usually 8–12 or more)"] if total >= 8 else []))


@calc("assist.capacity", "Capacity assessment (four domains)", "psychiatry", "Decision-specific capacity across the four functional domains.",
      Q("decision", "The decision being made", "text"),
      *yes(("understand", "Understands the information relevant to the decision"), ("retain", "Retains it long enough to decide"),
           ("weigh", "Uses or weighs it as part of deciding"), ("communicate", "Communicates the decision")),
      basis="Functional test of capacity (Appelbaum & Grisso; Mental Capacity Act 2005 s.3 domains)", approver="psychiatrist")
def capacity(a: dict) -> dict:
    if not (a.get("decision") or "").strip():
        raise ValueError("Say which decision this is about.")
    doms = [("Understand", a.get("understand")), ("Retain", a.get("retain")), ("Use or weigh", a.get("weigh")), ("Communicate", a.get("communicate"))]
    lacking = [d for d, v in doms if not v]
    has = not lacking
    return res(4 - len(lacking), "Has capacity for this decision" if has else "Lacks capacity for this decision", "ok" if has else "warn",
               f"For: {a['decision']}.", [(d, "met" if v else "not met") for d, v in doms], [f"{d} not met" for d in lacking],
               ["Record the steps taken to support the person to decide"] + ([] if has else ["Act in the person's best interests; consult family and the legal framework"]))


# ================================================================ dialysis
@calc("assist.uf_goal", "Ultrafiltration goal", "dialysis", "UF volume and rate for today's session, with the hypotension-risk threshold.",
      Q("pre_weight", "Pre-dialysis weight", "float", "kg"), Q("dry_weight", "Target (dry) weight", "float", "kg"),
      Q("hours", "Session length", "float", "h"), Q("intake_ml", "Fluid taken during the session (incl. washback)", "float", "mL", required=False),
      Q("last_post_weight", "Weight after the last session", "float", "kg", required=False),
      basis="UF rate above 13 mL/kg/h linked to intradialytic hypotension and mortality (Flythe et al., Kidney Int 2011)", approver="physician")
def uf(a: dict) -> dict:
    pre, dry, h = _num(a.get("pre_weight"), "Pre-weight"), _num(a.get("dry_weight"), "Dry weight"), _num(a.get("hours"), "Hours")
    if h <= 0:
        raise ValueError("Hours must be above 0.")
    vol = (pre - dry) * 1000 + float(a.get("intake_ml") or 0)
    rate = vol / h / dry
    rows = [("UF goal", f"{vol:,.0f} mL"), ("UF rate", f"{rate:.1f} mL/kg/h"), ("Per hour", f"{vol / h:,.0f} mL/h")]
    flags = []
    if a.get("last_post_weight"):
        idwg = (pre - float(a["last_post_weight"])) / dry * 100
        rows.append(("Weight gain since last session", f"{idwg:.1f}%"))
        if idwg > 4:
            flags.append(f"Interdialytic weight gain {idwg:.1f}% is above 4%")
    if rate > 13:
        flags.append(f"UF rate {rate:.1f} mL/kg/h is above 13: high risk of hypotension")
    acts = ["Consider a longer or extra session, or accept a higher post-weight, per the renal doctor"] if rate > 13 else []
    if vol < 0:
        flags.append("Pre-weight is below the dry weight: check the target")
    return res(round(rate, 1), f"{vol:,.0f} mL at {rate:.1f} mL/kg/h", "critical" if rate > 13 else "warn" if rate > 10 or flags else "ok",
               f"Remove {vol:,.0f} mL over {h:g} h.", rows, flags, acts + ["Machine settings are entered by the nurse; HEAL never runs the machine"])


@calc("assist.idh_risk", "Intradialytic hypotension risk", "dialysis", "Rule-based flags for low blood pressure during today's session.",
      Q("pre_sbp", "Pre-dialysis systolic BP", "int", "mmHg"), Q("uf_rate", "Planned UF rate", "float", "mL/kg/h"),
      Q("episodes_last5", "Hypotension episodes in the last 5 sessions", "int"),
      *yes(("diabetic", "Diabetic"), ("age65", "Age 65 or over"), ("bp_meds_today", "Took blood pressure tablets before the session"), ("cardiac", "Heart failure or LVH")),
      basis="Known risk factors (KDOQI 2015 HD adequacy; Flythe 2015); not a validated score")
def idh(a: dict) -> dict:
    sbp, r, ep = _num(a.get("pre_sbp"), "Pre SBP"), _num(a.get("uf_rate"), "UF rate"), _num(a.get("episodes_last5"), "Episodes")
    hits = [x for x, on in (("Pre-dialysis SBP under 100", sbp < 100), ("UF rate above 13", r > 13), ("UF rate 10–13", 10 < r <= 13),
                            (f"{ep:g} recent episodes", ep >= 2), ("Diabetic", a.get("diabetic")), ("Age 65 or over", a.get("age65")),
                            ("BP tablets before session", a.get("bp_meds_today")), ("Heart failure or LVH", a.get("cardiac"))) if on]
    n = len(hits)
    band, tone = ("High", "critical") if n >= 4 or sbp < 100 or (r > 13 and ep >= 2) else ("Moderate", "warn") if n >= 2 else ("Low", "ok")
    return res(n, f"{band} risk", tone, f"{n} risk factor{'s' if n != 1 else ''}.", [], hits,
               ["BP every 15 minutes", "Cool dialysate or UF profiling if the renal doctor agrees", "Hold BP tablets before sessions: ask the doctor"]
               if band != "Low" else ["Usual monitoring"])


@calc("assist.dialysis_adequacy", "Dialysis adequacy (URR and Kt/V)", "dialysis", "Urea reduction ratio and single-pool Kt/V from pre and post urea.",
      Q("pre_urea", "Pre-dialysis urea", "float", "mmol/L"), Q("post_urea", "Post-dialysis urea", "float", "mmol/L"),
      Q("hours", "Session length", "float", "h"), Q("uf_litres", "Fluid removed", "float", "L"), Q("post_weight", "Post-dialysis weight", "float", "kg"),
      basis="URR; Daugirdas second-generation spKt/V (1993); KDOQI target spKt/V 1.2 or more (thrice weekly)")
def adequacy(a: dict) -> dict:
    pre, post, t, uf_l, w = (_num(a.get(k), k) for k in ("pre_urea", "post_urea", "hours", "uf_litres", "post_weight"))
    if pre <= 0 or post <= 0 or w <= 0:
        raise ValueError("Urea and weight must be above 0.")
    r = post / pre
    urr = (1 - r) * 100
    ktv = -math.log(r - 0.008 * t) + (4 - 3.5 * r) * uf_l / w
    ok = ktv >= 1.2 and urr >= 65
    return res(round(ktv, 2), "Adequate" if ok else "Below target", "ok" if ok else "warn", f"spKt/V {ktv:.2f}; URR {urr:.0f}%.",
               [("URR", f"{urr:.0f}% (target 65% or more)"), ("spKt/V", f"{ktv:.2f} (target 1.2 or more)")], [] if ok else ["Below the adequacy target"],
               [] if ok else ["Check access flow, recirculation, session time and blood sampling technique; tell the renal doctor"])


# ================================================================ pharmacy
@calc("assist.renal_hepatic", "Kidney and liver function for dosing", "pharmacy",
      "Cockcroft–Gault creatinine clearance and Child–Pugh class, the two numbers most dose adjustments need.",
      Q("age", "Age", "int", "years"), Q("weight_kg", "Weight", "float", "kg"), Q("sex", "Sex", "choice", options=SEX),
      Q("creatinine", "Serum creatinine", "float", "µmol/L"),
      Q("bilirubin", "Bilirubin", "float", "µmol/L", required=False), Q("albumin", "Albumin", "float", "g/L", required=False),
      Q("inr", "INR", "float", required=False),
      Q("ascites", "Ascites", "choice", options=(("1", "None"), ("2", "Mild"), ("3", "Moderate to severe")), required=False),
      Q("encephalopathy", "Encephalopathy", "choice", options=(("1", "None"), ("2", "Grade 1–2"), ("3", "Grade 3–4")), required=False),
      Q("drug_name", "Drug to check against the formulary", "text", required=False),
      basis="Cockcroft–Gault (1976); Child–Pugh (Pugh 1973)", approver="physician")
def renal_hepatic(a: dict) -> dict:
    age, w, cr = _num(a.get("age"), "Age"), _num(a.get("weight_kg"), "Weight"), _num(a.get("creatinine"), "Creatinine")
    crcl = (140 - age) * w * (1.23 if (a.get("sex") or "M") == "M" else 1.04) / cr
    rows = [("Creatinine clearance", f"{crcl:.0f} mL/min")]
    flags = []
    stage = "normal" if crcl >= 90 else "mild" if crcl >= 60 else "moderate" if crcl >= 30 else "severe" if crcl >= 15 else "kidney failure"
    if crcl < 60:
        flags.append(f"Kidney function {stage} (CrCl {crcl:.0f})")
    cp = None
    if all(a.get(k) not in (None, "") for k in ("bilirubin", "albumin", "inr", "ascites", "encephalopathy")):
        b, alb, inr = float(a["bilirubin"]), float(a["albumin"]), float(a["inr"])
        cp = (1 if b < 34 else 2 if b <= 50 else 3) + (1 if alb > 35 else 2 if alb >= 28 else 3) + (1 if inr < 1.7 else 2 if inr <= 2.3 else 3) \
            + int(a["ascites"]) + int(a["encephalopathy"])
        cls = "A" if cp <= 6 else "B" if cp <= 9 else "C"
        rows.append(("Child–Pugh", f"{cp} (class {cls})"))
        if cls != "A":
            flags.append(f"Child–Pugh class {cls}: check hepatic dose advice")
    acts = []
    if a.get("drug_name"):
        acts.append(f"Check {a['drug_name']} against the formulary renal threshold using CrCl {crcl:.0f}")
    acts.append("The prescriber decides any dose change")
    return res(round(crcl), f"CrCl {crcl:.0f} mL/min" + (f" · Child–Pugh {cp}" if cp else ""), "warn" if flags else "ok",
               f"Kidney function {stage}.", rows, flags, acts)


# ================================================================ medicine: stroke and bleeding risk (anticoagulation)
@calc("assist.cha2ds2vasc", "Stroke risk in AF (CHA2DS2-VASc)", "medicine",
      "Stroke risk in atrial fibrillation, the score that decides whether to offer an anticoagulant.",
      Q("age", "Age", "int", "years"), Q("sex", "Sex", "choice", options=SEX),
      *yes(("chf", "Heart failure or LV dysfunction"), ("hypertension", "Hypertension"), ("diabetes", "Diabetes"),
           ("stroke_tia", "Previous stroke, TIA or thromboembolism"), ("vascular", "Vascular disease (MI, PAD, aortic plaque)")),
      basis="CHA2DS2-VASc (Lip et al., Chest 2010); ESC 2020 AF guideline thresholds")
def cha2ds2vasc(a: dict) -> dict:
    age = _num(a.get("age"), "Age")
    female = (a.get("sex") or "M") == "F"
    pts = [("Heart failure", a.get("chf"), 1), ("Hypertension", a.get("hypertension"), 1),
           ("Age 75 or over", age >= 75, 2), ("Diabetes", a.get("diabetes"), 1),
           ("Stroke, TIA or thromboembolism", a.get("stroke_tia"), 2), ("Vascular disease", a.get("vascular"), 1),
           ("Age 65 to 74", 65 <= age < 75, 1), ("Female sex", female, 1)]
    score = sum(p for _, on, p in pts if on)
    other = score - (1 if female else 0)  # female sex alone is a risk modifier, not a reason to treat
    if other >= 2:
        band, tone, acts = "High risk", "warn", ["Offer an oral anticoagulant unless contraindicated",
                                                 "Check bleeding risk (HAS-BLED) and fix what can be fixed"]
    elif other == 1:
        band, tone, acts = "Intermediate risk", "info", ["Consider an oral anticoagulant; decide with the patient"]
    else:
        band, tone, acts = "Low risk", "ok", ["No anticoagulant needed for stroke prevention", "Reassess yearly or if things change"]
    return res(score, band, tone, f"CHA2DS2-VASc {score}: {band.lower()}.",
               [(n, f"+{p}") for n, on, p in pts if on], [], acts)


@calc("assist.hasbled", "Bleeding risk on anticoagulation (HAS-BLED)", "medicine",
      "Major bleeding risk on an anticoagulant, and the risk factors that can be changed.",
      Q("age", "Age", "int", "years"),
      *yes(("uncontrolled_htn", "Uncontrolled hypertension (systolic over 160)"),
           ("renal", "Abnormal kidney function (dialysis, transplant or creatinine 200 µmol/L or more)"),
           ("liver", "Abnormal liver function (cirrhosis, or bilirubin over 2x / enzymes over 3x normal)"),
           ("stroke", "Previous stroke"), ("bleeding", "Previous major bleeding or bleeding tendency"),
           ("labile_inr", "Labile INR (time in range under 60%)"),
           ("drugs", "Antiplatelet or NSAID use"), ("alcohol", "Alcohol 8 or more drinks a week")),
      basis="HAS-BLED (Pisters et al., Chest 2010)")
def hasbled(a: dict) -> dict:
    age = _num(a.get("age"), "Age")
    pts = [("Hypertension", a.get("uncontrolled_htn"), True), ("Kidney function", a.get("renal"), False),
           ("Liver function", a.get("liver"), False), ("Stroke", a.get("stroke"), False),
           ("Bleeding", a.get("bleeding"), False), ("Labile INR", a.get("labile_inr"), True),
           ("Elderly (over 65)", age > 65, False), ("Antiplatelet or NSAID", a.get("drugs"), True),
           ("Alcohol", a.get("alcohol"), True)]
    score = sum(1 for _, on, _ in pts if on)
    fixable = [n for n, on, can in pts if on and can]
    band, tone = ("High risk", "warn") if score >= 3 else ("Moderate risk", "info") if score == 2 else ("Low risk", "ok")
    acts = [f"Address: {', '.join(fixable)}"] if fixable else []
    acts.append("Review more often" if score >= 3 else "Usual review")
    acts.append("A high score is a reason to fix risk factors and watch closely, not on its own to withhold anticoagulation")
    return res(score, band, tone, f"HAS-BLED {score}: {band.lower()}.", [(n, "+1") for n, on, _ in pts if on],
               [f"{len(fixable)} risk factor(s) can be changed"] if fixable else [], acts)


# ================================================================ dietetics
@calc("assist.must", "Malnutrition screen (MUST)", "dietetics", "Malnutrition Universal Screening Tool with the care pathway it triggers.",
      Q("weight_kg", "Weight now", "float", "kg"), Q("height_cm", "Height", "float", "cm"),
      Q("weight_3_6m_ago", "Weight 3–6 months ago", "float", "kg", required=False),
      Q("acute_no_intake", "Acutely ill and no intake for more than 5 days", "bool", required=False),
      basis="BAPEN 'MUST' (2003)", record=True)
def must(a: dict) -> dict:
    w, h = _num(a.get("weight_kg"), "Weight"), _num(a.get("height_cm"), "Height")
    bmi = w / (h / 100) ** 2
    s1 = 0 if bmi > 20 else 1 if bmi >= 18.5 else 2
    s2, loss = 0, None
    if a.get("weight_3_6m_ago"):
        loss = (float(a["weight_3_6m_ago"]) - w) / float(a["weight_3_6m_ago"]) * 100
        s2 = 0 if loss < 5 else 1 if loss <= 10 else 2
    s3 = 2 if a.get("acute_no_intake") else 0
    total = s1 + s2 + s3
    band, tone, acts = (("Low risk", "ok", ["Routine care; rescreen weekly in hospital"]) if total == 0 else
                        ("Medium risk", "warn", ["Observe: record intake for 3 days", "Rescreen weekly"]) if total == 1 else
                        ("High risk", "critical", ["Refer to the dietitian", "Set goals, improve intake, monitor and review the care plan weekly"]))
    return res(total, band, tone, f"MUST {total}: {band.lower()}.",
               [("BMI", f"{bmi:.1f} (+{s1})"), ("Unplanned weight loss", f"{loss:.1f}% (+{s2})" if loss is not None else "not known (+0)"),
                ("Acute disease effect", f"+{s3}")], ["BMI over 30: obese"] if bmi > 30 else [], acts)


DIET = {"ward": ("General ward", 25, 30, 1.0, 1.2), "critical": ("Critically ill, acute phase", 20, 25, 1.3, 1.3),
        "recovery": ("Recovering or older adult", 30, 30, 1.0, 1.2), "ckd": ("CKD 3–5, not on dialysis", 25, 35, 0.6, 0.8),
        "dialysis": ("On dialysis", 25, 35, 1.0, 1.2)}


@calc("assist.nutrition_targets", "Calorie, protein and feed rate", "dietetics",
      "Daily energy and protein targets for the condition, and the tube feed rate to meet them.",
      Q("weight_kg", "Weight", "float", "kg"), Q("height_cm", "Height", "float", "cm"), Q("sex", "Sex", "choice", options=SEX),
      Q("condition", "Situation", "choice", options=tuple((k, v[0]) for k, v in DIET.items())),
      Q("formula_kcal_ml", "Feed energy density", "choice", options=(("1.0", "1.0 kcal/mL"), ("1.5", "1.5 kcal/mL"), ("2.0", "2.0 kcal/mL")), required=False),
      Q("feed_hours", "Feeding hours per day", "int", "h", required=False),
      basis="ESPEN ward and ICU guidance (2019); KDOQI nutrition in CKD (2020); adjusted weight for BMI 30 or more", approver="dietitian")
def targets(a: dict) -> dict:
    w, h = _num(a.get("weight_kg"), "Weight"), _num(a.get("height_cm"), "Height")
    b = _body(w, h, a.get("sex") or "M")
    use = w if b["bmi"] < 30 else b["ibw"] + 0.25 * (w - b["ibw"])
    label, klo, khi, plo, phi = DIET[a.get("condition") or "ward"]
    rows = [("Weight used", f"{use:.0f} kg" + (" (adjusted for BMI)" if use != w else "")),
            ("Energy", f"{klo * use:,.0f}–{khi * use:,.0f} kcal/day ({klo}–{khi} kcal/kg)"),
            ("Protein", f"{plo * use:.0f}–{phi * use:.0f} g/day ({plo}–{phi} g/kg)")]
    if a.get("formula_kcal_ml"):
        dens, hrs = float(a["formula_kcal_ml"]), int(a.get("feed_hours") or 24)
        mid = (klo + khi) / 2 * use
        rows.append(("Feed rate", f"{mid / dens / hrs:.0f} mL/h over {hrs} h ({mid / dens:,.0f} mL/day)"))
    return res(round((klo + khi) / 2 * use), label, "info", f"{label}: about {(klo + khi) / 2 * use:,.0f} kcal and {(plo + phi) / 2 * use:.0f} g protein a day.",
               rows, ["Refeeding risk: start low and build up if intake has been poor"] if a.get("condition") == "critical" else [],
               ["Check refeeding risk and electrolytes before starting a feed", "Review weekly against weight and intake"])


# ================================================================ physio, OT, social work
@calc("assist.mobility_outcomes", "Mobility outcome measures", "physio", "Timed Up and Go, Berg Balance and 6-minute walk against usual cut-offs.",
      Q("tug_s", "Timed Up and Go", "float", "s", required=False), Q("berg", "Berg Balance Scale (0–56)", "int", required=False),
      Q("walk6_m", "6-minute walk distance", "float", "m", required=False), Q("previous_walk6_m", "Previous 6-minute walk", "float", "m", required=False),
      basis="TUG over 13.5 s (Shumway-Cook 2000); Berg 45 or less (Berg 1992); 6MWT minimal important change about 30 m", record=True)
def mobility(a: dict) -> dict:
    rows, flags = [], []
    if a.get("tug_s") not in (None, ""):
        t = float(a["tug_s"])
        rows.append(("Timed Up and Go", f"{t:g} s"))
        if t > 13.5:
            flags.append(f"TUG {t:g} s: raised falls risk")
    if a.get("berg") not in (None, ""):
        bg = int(a["berg"])
        rows.append(("Berg", f"{bg}/56"))
        if bg <= 45:
            flags.append(f"Berg {bg}: raised falls risk" + ("; consider a walking aid" if bg < 41 else ""))
    if a.get("walk6_m") not in (None, ""):
        d = float(a["walk6_m"])
        rows.append(("6-minute walk", f"{d:g} m"))
        if a.get("previous_walk6_m") not in (None, ""):
            ch = d - float(a["previous_walk6_m"])
            rows.append(("Change", f"{ch:+.0f} m"))
            if abs(ch) >= 30:
                flags.append(f"6MWT changed {ch:+.0f} m: a meaningful {'gain' if ch > 0 else 'loss'}")
    if not rows:
        raise ValueError("Enter at least one measure.")
    return res(None, "Falls risk raised" if any("falls" in f for f in flags) else "Recorded", "warn" if any("falls" in f for f in flags) else "ok",
               f"{len(rows)} measures recorded.", rows, flags, ["Falls prevention plan and supervised mobility"] if any("falls" in f for f in flags) else [])


@calc("assist.moca", "Cognitive screen (MoCA)", "occ_therapy", "Montreal Cognitive Assessment total with the education adjustment.",
      Q("score", "MoCA total (0–30)", "int"), Q("education_12_or_less", "12 years of education or less", "bool", required=False),
      basis="MoCA (Nasreddine et al., 2005): 26 or more is in the normal range", approver="occupational_therapist")
def moca(a: dict) -> dict:
    s = int(_num(a.get("score"), "Score"))
    if not 0 <= s <= 30:
        raise ValueError("MoCA is 0 to 30.")
    adj = min(30, s + (1 if a.get("education_12_or_less") else 0))
    band, tone = ("Normal range", "ok") if adj >= 26 else ("Mild impairment range", "warn") if adj >= 18 else ("Moderate or worse impairment range", "critical")
    return res(adj, band, tone, f"MoCA {adj}/30" + (" (with +1 for education)" if adj != s else "") + ".", [("Raw", s), ("Adjusted", adj)], [],
               ["A screen, not a diagnosis: consider medical review and a functional kitchen or community assessment"] if adj < 26 else ["No further cognitive testing needed for discharge"])


@calc("assist.hits_screen", "Domestic violence screen (HITS)", "social_work",
      "HITS screen (Hurt, Insult, Threaten, Scream), asked privately, with the escalation it calls for.",
      *(Q(k, f"How often does your partner {lab}?", "choice", options=(("1", "Never"), ("2", "Rarely"), ("3", "Sometimes"), ("4", "Fairly often"), ("5", "Frequently")))
        for k, lab in (("hurt", "physically hurt you"), ("insult", "insult or talk down to you"), ("threaten", "threaten you with harm"), ("scream", "scream or curse at you"))),
      basis="HITS (Sherin et al., Fam Med 1998): above 10 is positive", approver="social_worker")
def hits(a: dict) -> dict:
    total = sum(int(a.get(k) or 1) for k in ("hurt", "insult", "threaten", "scream"))
    pos = total > 10
    return res(total, "Positive" if pos else "Negative", "critical" if pos else "ok", f"HITS {total} of 20.", [], [],
               ["Safety plan with the patient, in private", "Follow the hospital safeguarding procedure and offer support services",
                "Document in the patient's own words; do not share with the partner"] if pos else ["Offer information on support services anyway"])


# ================================================================ laboratory
DELTA = {"potassium": ("Potassium", "mmol/L", 1.0, None, 2.5, 6.5), "sodium": ("Sodium", "mmol/L", 8, None, 120, 160),
         "creatinine": ("Creatinine", "µmol/L", None, 50, None, None), "haemoglobin": ("Haemoglobin", "g/L", 20, None, 60, 200),
         "platelets": ("Platelets", "×10⁹/L", None, 50, 20, 1000), "glucose": ("Glucose", "mmol/L", None, 50, 2.5, 25),
         "calcium": ("Calcium (adjusted)", "mmol/L", 0.4, None, 1.8, 3.2)}


@calc("assist.autovalidate", "Auto-validation and delta check", "lab",
      "Release or hold one result: critical limits, change since the last result, and sample quality.",
      Q("analyte", "Test", "choice", options=tuple((k, v[0]) for k, v in DELTA.items())), Q("value", "Result now", "float"),
      Q("previous", "Previous result", "float", required=False), Q("hours_since", "Hours since previous", "float", "h", required=False),
      *yes(("haemolysed", "Sample haemolysed"), ("lipaemic", "Sample lipaemic"), ("icteric", "Sample icteric")),
      basis="Delta and critical limits are typical starting values; set your laboratory's own in the rule table", patient=False)
def autoval(a: dict) -> dict:
    name, unit, d_abs, d_pct, lo, hi = DELTA[a.get("analyte") or "potassium"]
    v = _num(a.get("value"), "Result")
    reasons = []
    if lo is not None and v < lo or hi is not None and v > hi:
        reasons.append(f"Critical value ({v:g} {unit}): phone the ward and log the call")
    if a.get("previous") not in (None, ""):
        p = float(a["previous"])
        ch = v - p
        pct = abs(ch) / p * 100 if p else 0
        if (d_abs and abs(ch) >= d_abs) or (d_pct and pct >= d_pct):
            reasons.append(f"Delta check failed: {ch:+g} {unit} ({pct:.0f}%)" + (f" in {float(a['hours_since']):g} h" if a.get("hours_since") else ""))
    if a.get("haemolysed") and a.get("analyte") == "potassium":
        reasons.append("Haemolysed sample: potassium falsely raised; request recollection")
    elif a.get("haemolysed"):
        reasons.append("Haemolysed sample: check the analyte's haemolysis index limit")
    if a.get("lipaemic"):
        reasons.append("Lipaemic: check indices; ultracentrifuge if needed")
    if a.get("icteric") and a.get("analyte") == "creatinine":
        reasons.append("Icteric: creatinine (Jaffe) may read falsely low")
    hold = bool(reasons)
    return res(v, "Hold for scientist review" if hold else "OK to auto-release", "critical" if any("Critical" in r for r in reasons) else "warn" if hold else "ok",
               f"{name} {v:g} {unit}.", [("Delta limit", f"{d_abs:g} {unit}" if d_abs else f"{d_pct}%"), ("Critical limits", f"{lo}–{hi}" if lo is not None else "none set")],
               reasons, ["A scientist reviews and releases"] if hold else ["Release"])


@calc("assist.westgard", "QC drift check (Westgard rules)", "lab",
      "Run the Westgard multirules over recent QC values for one control level.",
      Q("mean", "Target mean", "float"), Q("sd", "Target SD", "float"),
      Q("values", "QC results, oldest first, comma separated", "text"),
      basis="Westgard multirule QC (Westgard et al., Clin Chem 1981)", patient=False)
def westgard(a: dict) -> dict:
    m, sd = _num(a.get("mean"), "Mean"), _num(a.get("sd"), "SD")
    if sd <= 0:
        raise ValueError("SD must be above 0.")
    try:
        vals = [float(x) for x in re.split(r"[,\s;]+", str(a.get("values") or "").strip()) if x]
    except ValueError:
        raise ValueError("QC results must be numbers separated by commas.") from None
    if len(vals) < 2:
        raise ValueError("Enter at least 2 QC results.")
    z = [(v - m) / sd for v in vals]
    rules = []
    if abs(z[-1]) > 3:
        rules.append(("1-3s", "reject", "Latest result beyond 3 SD"))
    if len(z) >= 2 and ((z[-1] > 2 and z[-2] > 2) or (z[-1] < -2 and z[-2] < -2)):
        rules.append(("2-2s", "reject", "Two in a row beyond 2 SD on the same side (systematic error)"))
    if len(z) >= 2 and ((z[-1] > 2 and z[-2] < -2) or (z[-1] < -2 and z[-2] > 2)):
        rules.append(("R-4s", "reject", "Range between the last two exceeds 4 SD (random error)"))
    if len(z) >= 4 and (all(x > 1 for x in z[-4:]) or all(x < -1 for x in z[-4:])):
        rules.append(("4-1s", "reject", "Four in a row beyond 1 SD on the same side (shift)"))
    if len(z) >= 10 and (all(x > 0 for x in z[-10:]) or all(x < 0 for x in z[-10:])):
        rules.append(("10x", "reject", "Ten in a row on the same side of the mean (trend)"))
    if abs(z[-1]) > 2 and not rules:
        rules.append(("1-2s", "warning", "Latest result beyond 2 SD: inspect the other rules"))
    reject = any(r[1] == "reject" for r in rules)
    return res(round(z[-1], 2), "Reject run" if reject else "Warning" if rules else "In control", "critical" if reject else "warn" if rules else "ok",
               f"Latest z = {z[-1]:+.2f} over {len(vals)} results.", [(f"#{i + 1}", f"{v:g} (z {zz:+.1f})") for i, (v, zz) in enumerate(zip(vals, z))][-10:],
               [f"{r[0]}: {r[2]}" for r in rules], ["Hold patient results; troubleshoot (reagent, calibration, instrument) and rerun QC"] if reject else [])


@calc("assist.anaemia_pattern", "Anaemia pattern", "lab", "Classifies an anaemia from Hb, MCV and ferritin and lists the usual next tests.",
      Q("hb", "Haemoglobin", "float", "g/L"), Q("mcv", "MCV", "float", "fL"), Q("sex", "Sex", "choice", options=SEX),
      Q("ferritin", "Ferritin", "float", "µg/L", required=False), Q("retic", "Reticulocytes", "float", "×10⁹/L", required=False),
      basis="WHO anaemia thresholds (Hb under 130 men, 120 women); standard MCV-based work-up", approver="physician")
def anaemia(a: dict) -> dict:
    hb, mcv = _num(a.get("hb"), "Hb"), _num(a.get("mcv"), "MCV")
    cut = 130 if (a.get("sex") or "M") == "M" else 120
    if hb >= cut:
        return res(hb, "Not anaemic", "ok", f"Hb {hb:g} is at or above {cut}.", [], [], [])
    sev = "severe" if hb < 80 else "moderate" if hb < 110 else "mild"
    fer = a.get("ferritin")
    if mcv < 80:
        kind = "Microcytic"
        nxt = ["Ferritin and iron studies" if fer in (None, "") else ("Iron deficiency likely: look for the cause (GI loss, diet, menstrual)" if float(fer) < 30
                                                                     else "Ferritin not low: haemoglobin electrophoresis for thalassaemia trait; consider anaemia of inflammation")]
    elif mcv > 100:
        kind, nxt = "Macrocytic", ["B12 and folate", "Liver function, TSH, alcohol history", "Blood film; reticulocytes"]
    else:
        kind, nxt = "Normocytic", ["Reticulocytes", "Renal function", "CRP, blood film; haemolysis screen if reticulocytes are high"]
    if a.get("retic") not in (None, "") and float(a["retic"]) > 100:
        nxt.append("Reticulocytes raised: think bleeding or haemolysis (LDH, bilirubin, haptoglobin, DAT)")
    return res(hb, f"{kind} anaemia, {sev}", "critical" if sev == "severe" else "warn", f"Hb {hb:g} g/L, MCV {mcv:g} fL.", [("Threshold", f"{cut} g/L")], [],
               nxt + ["A doctor orders any tests"])


@calc("assist.interference", "Sample interference troubleshooter", "lab", "Which results haemolysis, lipaemia or icterus can affect, and what to do.",
      *yes(("haemolysed", "Haemolysed"), ("lipaemic", "Lipaemic"), ("icteric", "Icteric")), basis="Common HIL interferences (CLSI C56-A)", patient=False)
def interference(a: dict) -> dict:
    rows, acts = [], []
    if a.get("haemolysed"):
        rows.append(("Haemolysis", "potassium, LDH, AST, phosphate, magnesium falsely high; troponin T and others assay-dependent"))
        acts.append("Recollect for potassium; avoid small needles, vigorous shaking and pneumatic tube delays")
    if a.get("lipaemic"):
        rows.append(("Lipaemia", "photometric assays; indirect ISE sodium falsely low (pseudohyponatraemia)"))
        acts.append("Ultracentrifuge, or measure sodium by direct ISE (blood gas)")
    if a.get("icteric"):
        rows.append(("Icterus", "creatinine (Jaffe) falsely low; cholesterol and some enzymatic assays"))
        acts.append("Use an enzymatic creatinine method")
    if not rows:
        raise ValueError("Tick at least one interference.")
    return res(None, f"{len(rows)} interference{'s' if len(rows) > 1 else ''}", "warn", "Check each affected result against your HIL index limits.", rows, [], acts)


# ================================================================ operations
@calc("assist.start_triage", "Mass casualty triage (START)", "ems", "Simple Triage and Rapid Treatment category for one casualty.",
      Q("walking", "Can walk", "bool", required=False), Q("breathing", "Breathing (after opening the airway)", "bool", required=False),
      Q("rr", "Respiratory rate", "int", "/min", required=False), Q("radial_pulse", "Radial pulse present", "bool", required=False),
      Q("cap_refill_s", "Capillary refill", "float", "s", required=False), Q("obeys", "Follows simple commands", "bool", required=False),
      basis="START triage (Hoag Hospital / Newport Beach Fire, 1983)", patient=False)
def start(a: dict) -> dict:
    def out(tag, tone, why):
        return res(None, tag, tone, why, [], [], [{"Immediate (red)": "Treat and transport first", "Delayed (yellow)": "Treat after red",
                                                   "Minor (green)": "Direct to the minor injuries area", "Expectant (black)": "Comfort care; re-triage when resources allow"}[tag]])
    if a.get("walking"):
        return out("Minor (green)", "ok", "Walking wounded.")
    if not a.get("breathing"):
        return out("Expectant (black)", "critical", "Not breathing after the airway is opened.")
    rr = a.get("rr")
    if rr not in (None, "") and float(rr) > 30:
        return out("Immediate (red)", "critical", "Respiratory rate above 30.")
    if not a.get("radial_pulse") or (a.get("cap_refill_s") not in (None, "") and float(a["cap_refill_s"]) > 2):
        return out("Immediate (red)", "critical", "No radial pulse or capillary refill over 2 seconds.")
    if not a.get("obeys"):
        return out("Immediate (red)", "critical", "Cannot follow simple commands.")
    return out("Delayed (yellow)", "warn", "Breathing, perfused and obeying, but cannot walk.")


@calc("assist.ssi_risk", "Surgical site infection risk (NNIS)", "surgery", "NNIS risk index from ASA, wound class and operation length.",
      Q("asa", "ASA grade", "choice", options=tuple((str(i), f"ASA {i}") for i in range(1, 6))),
      Q("wound_class", "Wound class", "choice", options=(("1", "I Clean"), ("2", "II Clean-contaminated"), ("3", "III Contaminated"), ("4", "IV Dirty"))),
      Q("duration_min", "Operation length", "int", "min"), Q("t_time_min", "75th centile time for this operation", "int", "min"),
      basis="NNIS risk index (Culver et al., Am J Med 1991)")
def ssi(a: dict) -> dict:
    pts = [("ASA 3 or more", int(a.get("asa") or 1) >= 3), ("Contaminated or dirty wound", int(a.get("wound_class") or 1) >= 3),
           ("Longer than the 75th centile", _num(a.get("duration_min"), "Duration") > _num(a.get("t_time_min"), "T time"))]
    n = sum(v for _, v in pts)
    return res(n, f"NNIS {n} of 3", ["ok", "info", "warn", "critical"][n], f"NNIS risk index {n}.", [(p, "yes" if v else "no") for p, v in pts], [],
               ["Prophylactic antibiotic within 60 min of incision (prescribed)", "Normothermia, glucose control, clipping not shaving"]
               + (["Wound review at 48 h and before discharge"] if n >= 2 else []))


@calc("assist.no_show_risk", "No-show risk", "opd", "Rule-based flags for a missed clinic appointment, so reminders go where they matter.",
      Q("prior_no_shows", "Missed appointments in the last year", "int"), Q("lead_days", "Days between booking and appointment", "int"),
      *yes(("new_patient", "New patient"), ("no_phone", "No working phone number"), ("far", "Lives over 30 km away or no transport"),
           ("monday_or_early", "Monday or first slot of the day")),
      basis="Common predictors in outpatient no-show studies (Dantas et al., 2018 review); not a validated score")
def noshow(a: dict) -> dict:
    prior, lead = _num(a.get("prior_no_shows"), "Missed appointments"), _num(a.get("lead_days"), "Lead time")
    pts = [("Missed 2 or more in the last year", prior >= 2, 3), ("Missed 1", prior == 1, 1), ("Booked over 4 weeks ahead", lead > 28, 2),
           ("New patient", a.get("new_patient"), 1), ("No working phone", a.get("no_phone"), 2), ("Distance or transport", a.get("far"), 1),
           ("Monday or first slot", a.get("monday_or_early"), 1)]
    score = sum(p for _, on, p in pts if on)
    band, tone = ("High", "warn") if score >= 4 else ("Medium", "info") if score >= 2 else ("Low", "ok")
    return res(score, f"{band} risk", tone, f"{score} points.", [(n, f"+{p}") for n, on, p in pts if on], [],
               ["Phone reminder 2 days before", "Offer an earlier or video slot"] if band == "High" else ["SMS reminder 2 days before"] if band == "Medium" else ["Usual reminder"])


# ================================================================ plumbing
def _summary_text(c: Calc, r: dict) -> str:
    lines = [c.display.upper(), f"Result: {r['band']}" + (f" (score {r['score']})" if r.get("score") not in (None, "") else ""), r["summary"]]
    if r["breakdown"]:
        lines.append("\nBreakdown:")
        lines += [f"- {k}: {v}" for k, v in r["breakdown"]]
    if r["flags"]:
        lines.append("\nFlags:")
        lines += [f"- {f}" for f in r["flags"]]
    if r["actions"]:
        lines.append("\nSuggested next steps:")
        lines += [f"- {x}" for x in r["actions"]]
    lines.append(f"\nBasis: {c.basis}. {ADVISORY}")
    return "\n".join(lines)


PY = {"int": int, "float": float, "bool": bool, "choice": str, "text": str}


def _make(c: Calc):
    def run(ctx, **kw):
        answers = {q.name: kw.get(q.name) for q in c.fields}
        enc = p = None
        if kw.get("encounter_id") not in (None, ""):
            enc = ctx.get(Encounter, int(kw["encounter_id"]))
            if enc is None:
                raise ValueError(f"No visit {kw['encounter_id']}.")
            p = ctx.get(Patient, enc.patient_id)
            for f, key in c.vitals.items():
                if answers.get(f) in (None, ""):
                    v = (enc.vitals or {}).get(key)
                    if f == "consciousness" and v is not None:
                        v = "A" if v >= 15 else "CVPU"
                    answers[f] = v
        elif c.tier != "T0" and c.patient:
            raise ValueError("Pick the patient first.")
        for q in c.fields:
            v = answers.get(q.name)
            if q.required and q.type != "bool" and q.name not in c.vitals and v in (None, ""):
                raise ValueError(f"{q.label} is needed.")
            if q.type == "choice" and v not in (None, "") and q.options and str(v) not in {o[0] for o in q.options}:
                raise ValueError(f"{q.label}: choose one of the options.")
        r = c.fn(answers)
        r["basis"] = c.basis
        r["advisory"] = ADVISORY
        r["calculator"] = c.display
        if p:
            r["patient"] = p.full_name
        text = _summary_text(c, r)
        if c.approver:
            a = ctx.propose(action=c.name.replace(".", "_"), payload={"title": f"{c.display}: {r['band']}", "text": text, "kit": c.name, "dept": c.dept, "result": r},
                            rationale=r["summary"][:300], patient_id=p.id if p else None, encounter_id=enc.id if enc else None)
            r["approval_id"] = a.id
            r["waiting_for"] = a.required_role.replace("_", " ")
        elif c.record:
            title = f"{c.display}: {p.full_name}" if p else c.display
            n = ClinicalNote(encounter_id=enc.id if enc else None, department=c.dept, kind=c.name.split(".", 1)[1], title=title[:200], body=text,
                             drafted_by_agent=ctx.agent.name, requested_by=ctx.agent_for, status="draft")
            ctx.db.add(n)
            ctx.db.flush()
            r["note_id"], r["title"], r["body"] = n.id, n.title, text
        return r

    params = [inspect.Parameter("ctx", inspect.Parameter.POSITIONAL_OR_KEYWORD)]
    if c.patient:
        params.append(inspect.Parameter("encounter_id", inspect.Parameter.KEYWORD_ONLY, default=None, annotation=int))
    for q in c.fields:
        req = q.required and q.type != "bool" and q.name not in c.vitals
        params.append(inspect.Parameter(q.name, inspect.Parameter.KEYWORD_ONLY, annotation=PY[q.type],
                                        default=inspect.Parameter.empty if req else None))
    run.__signature__ = inspect.Signature(params)
    run.__name__ = c.name.replace(".", "_")
    run.__doc__ = c.description
    return run


CALC_BY_NAME = {c.name: c for c in CALCS}

for _c in CALCS:
    tool(_c.name, Tier(_c.tier), approver_role=_c.approver)(_make(_c))


def calc_rows() -> list[tuple]:
    """Rows for the tools table: name, display, department, description, tier, approver_role."""
    return [(c.name, c.display, c.dept, c.description, c.tier, c.approver) for c in CALCS]
