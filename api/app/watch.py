"""Live watch lists and pathway starts for the role assistants (rows in app/assistants.py WATCH_ROWS).

All read real hospital state. Only `ed.start_pathway` writes, and it writes job-list tasks (T1 paperwork): each step of a
pathway that is a clinical decision is addressed to the doctor as a reminder, never placed as an order.
"""

import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.autonomy import tool
from app.models import Bed, ClinicalNote, Encounter, Patient, Task, Tier
from app.tools import triage_score

INFECTION = ("fever", "febrile", "rigors", "cough", "pneumonia", "uti", "urinary", "cellulitis", "sepsis", "infection", "abscess", "diarrhoea", "wound")
PATHWAYS = {
    "sepsis": ("Sepsis", [
        ("ed_nurse", "Take blood cultures before any antibiotic"), ("ed_nurse", "Send lactate"),
        ("ed_physician", "Decide on IV antibiotics within 1 hour of recognition"), ("ed_physician", "Decide on IV fluids if hypotensive or lactate above 2"),
        ("ed_nurse", "Oxygen to target saturations"), ("ed_nurse", "Start hourly urine output")]),
    "stroke": ("Stroke", [
        ("ed_nurse", "Record the time last known well"), ("ed_nurse", "Capillary glucose"), ("ed_physician", "NIHSS and CT brain now"),
        ("ed_physician", "Decide on thrombolysis or thrombectomy referral within the time window")]),
    "chest_pain": ("Chest pain", [
        ("ed_nurse", "12-lead ECG within 10 minutes of arrival"), ("ed_nurse", "Send troponin"),
        ("ed_physician", "Review the ECG; decide on aspirin and the cath lab if STEMI")]),
    "pe": ("Pulmonary embolism", [
        ("ed_physician", "Wells score and PERC"), ("ed_physician", "Decide between D-dimer and CT pulmonary angiogram"),
        ("ed_nurse", "Continuous SpO2 monitoring")]),
    "trauma": ("Major trauma", [
        ("ed_physician", "Primary survey (ABCDE)"), ("ed_physician", "eFAST"), ("ed_nurse", "Two large-bore IV lines and bloods incl. group and screen"),
        ("ed_physician", "Check the massive transfusion trigger"), ("ed_nurse", "Log roll and secondary survey with the team")]),
}
WORDS = {
    "stroke": ("weakness", "facial droop", "slurred", "aphasia", "stroke", "hemiparesis", "numbness one side", "cannot speak"),
    "chest_pain": ("chest pain", "chest tightness", "angina", "stemi", "palpitations with chest"),
    "pe": ("pleuritic", "haemoptysis", "hemoptysis", "calf swelling", "pulmonary embol", "sudden breathless", "shortness of breath"),
    "trauma": ("fall from", "mva", "motor vehicle", "accident", "collision", "trauma", "stab", "assault", "injury", "fracture"),
}


def _has(text: str, words) -> list[str]:
    return [w for w in words if re.search(rf"\b{re.escape(w)}", text)]


def _mins(since: datetime | None) -> int:
    return int((datetime.now(timezone.utc) - since).total_seconds() // 60) if since else 0


@tool("ed.acuity_queue", Tier.T0)
def acuity_queue(ctx) -> list[dict]:
    """Everyone in the ED, sickest and longest-waiting first, with deterioration and waiting-time flags."""
    out = []
    for e in ctx.select(select(Encounter).where(Encounter.department == "ed", Encounter.status != "discharged")):
        p = ctx.get(Patient, e.patient_id)
        score, level, reasons = triage_score(e.vitals or {}) if e.vitals else (None, None, [])
        waited = _mins(e.arrived_at)
        flags = []
        if not e.vitals and waited >= 15:
            flags.append(f"No observations after {waited} min")
        if score is not None and score >= 7:
            flags.append("Early warning score 7 or more: emergency response")
        elif score is not None and score >= 5:
            flags.append("Early warning score 5 or more: urgent review")
        target = {1: 0, 2: 10, 3: 60, 4: 120, 5: 240}.get(e.triage_level or level or 0)
        if target is not None and waited > target and e.status == "waiting":
            flags.append(f"Waited {waited} min, over the {target} min target for its level")
        out.append({"encounter_id": e.id, "patient": p.full_name, "complaint": e.chief_complaint, "status": e.status,
                    "triage_level": e.triage_level, "warning_score": score, "waiting_minutes": waited, "flags": flags or ["none"], "why": reasons})
    return sorted(out, key=lambda r: (-(r["warning_score"] or 0), -len([f for f in r["flags"] if f != "none"]), -r["waiting_minutes"]))


def _pathways(enc: Encounter) -> list[dict]:
    text = (enc.chief_complaint or "").lower()
    v = enc.vitals or {}
    hits = []
    score = triage_score(v)[0] if v else 0
    qsofa = sum([(v.get("rr") or 0) >= 22, (v.get("sbp") or 999) <= 100, (v.get("gcs") or 15) < 15])
    inf = _has(text, INFECTION) + (["temperature"] if v.get("temp") and (v["temp"] >= 38 or v["temp"] <= 36) else [])
    if inf and (qsofa >= 2 or score >= 5):
        hits.append(("sepsis", f"Possible infection ({', '.join(inf)}) with qSOFA {qsofa}, early warning score {score}"))
    for key in ("stroke", "chest_pain", "pe", "trauma"):
        w = _has(text, WORDS[key])
        if key == "pe" and w and not ((v.get("hr") or 0) > 100 or (v.get("spo2") or 100) < 94 or "pleuritic" in w or "haemoptysis" in w):
            continue
        if w:
            hits.append((key, f"Complaint mentions {', '.join(w)}"))
    return [{"pathway": k, "name": PATHWAYS[k][0], "why": why, "checklist": [s for _, s in PATHWAYS[k][1]]} for k, why in hits]


@tool("ed.pathway_check", Tier.T0)
def pathway_check(ctx, encounter_id: int) -> dict:
    """Which time-critical pathways this patient's vitals and complaint trigger, with each pathway's checklist."""
    enc = ctx.get(Encounter, int(encounter_id))
    if enc is None:
        raise ValueError(f"No visit {encounter_id}.")
    p = ctx.get(Patient, enc.patient_id)
    found = _pathways(enc)
    return {"patient": p.full_name, "complaint": enc.chief_complaint, "triggered": found or "none",
            "note": "Start a pathway to put its checklist in the team's job list. Clinical steps go to the doctor to decide."}


@tool("ed.start_pathway", Tier.T1)
def start_pathway(ctx, encounter_id: int, pathway: str) -> dict:
    """Start the clock on a pathway: each checklist step becomes a job for the nurse or doctor, timed from now."""
    key = pathway.strip().lower().replace(" ", "_")
    if key not in PATHWAYS:
        raise ValueError(f"Pathway is one of: {', '.join(PATHWAYS)}.")
    enc = ctx.get(Encounter, int(encounter_id))
    if enc is None:
        raise ValueError(f"No visit {encounter_id}.")
    p = ctx.get(Patient, enc.patient_id)
    name, steps = PATHWAYS[key]
    started = datetime.now(timezone.utc).isoformat()
    ids = []
    for role, step in steps:
        t = Task(title=f"{name} pathway: {step} ({p.full_name})"[:200], department="ed", encounter_id=enc.id, assigned_role=role,
                 assigned_agent=ctx.agent.name, status="pending", tier=Tier.T1.value,
                 payload={"pathway": key, "started_at": started, "priority": "stat", "requested_by": ctx.agent_for, "from_tool": "ed.start_pathway"})
        ctx.db.add(t)
        ctx.db.flush()
        ids.append(t.id)
    return {"task_id": ids[0], "sent_to": "the ED team", "priority": "stat", "pathway": name, "steps": len(ids), "clock_started": started}


@tool("beds.discharge_prediction", Tier.T0)
def discharge_prediction(ctx) -> list[dict]:
    """Inpatients likely to go home today: a discharge summary is drafted or signed, or they are marked discharging."""
    out = []
    for e in ctx.select(select(Encounter).where(Encounter.status.in_(("admitted", "discharging", "in_treatment")), Encounter.bed_id.is_not(None))):
        why = []
        if e.status == "discharging":
            why.append("marked as discharging")
        notes = ctx.select(select(ClinicalNote).where(ClinicalNote.encounter_id == e.id, ClinicalNote.kind == "discharge_summary"))
        if notes:
            why.append("discharge summary " + ("signed" if any(n.status == "signed" for n in notes) else "drafted"))
        score = triage_score(e.vitals or {})[0] if e.vitals else None
        if not why:
            continue
        if score:
            why.append(f"but early warning score {score}")
        bed = ctx.get(Bed, e.bed_id)
        out.append({"encounter_id": e.id, "patient": ctx.get(Patient, e.patient_id).full_name, "bed": f"{bed.ward} {bed.label}",
                    "likelihood": "high" if len(why) >= 2 and not score else "medium", "why": why})
    return sorted(out, key=lambda r: r["likelihood"] != "high")


@tool("beds.capacity_forecast", Tier.T0)
def capacity_forecast(ctx) -> dict:
    """Beds free now, beds coming free (cleaning, likely discharges) and patients waiting, with an escalation level."""
    beds = ctx.select(select(Bed).where(~Bed.ward.startswith("ED")))
    total = len(beds) or 1
    free = sum(b.status == "free" for b in beds)
    cleaning = sum(b.status == "cleaning" for b in beds)
    occupied = sum(b.status == "occupied" for b in beds)
    likely = len(discharge_prediction(ctx))
    waiting = len(ctx.select(select(Encounter).where(Encounter.status == "admitted", Encounter.bed_id.is_(None)))) + \
        len(ctx.select(select(Task).where(Task.department == "bed_management", Task.status != "done")))
    occ = occupied / total * 100
    net = free + cleaning + likely - waiting
    level = "Red: escalate to the administrator" if net < 0 or occ >= 95 else "Amber: expedite discharges" if net <= 2 or occ >= 90 else "Green"
    return {"occupancy": f"{occ:.0f}%", "free_now": free, "cleaning (about 1 h)": cleaning, "likely_discharges_today": likely,
            "waiting_for_a_bed": waiting, "net_in_24h": net, "escalation": level}


@tool("infection.outbreak_check", Tier.T0)
def outbreak_check(ctx) -> list[dict]:
    """Two or more current patients on the same ward with the same infection signal in their complaint."""
    groups: dict[tuple[str, str], list[str]] = {}
    for e in ctx.select(select(Encounter).where(Encounter.status != "discharged")):
        bed = ctx.get(Bed, e.bed_id) if e.bed_id else None
        ward = bed.ward if bed else e.department
        for w in _has((e.chief_complaint or "").lower(), INFECTION):
            groups.setdefault((ward, w), []).append(ctx.get(Patient, e.patient_id).full_name)
    return [{"ward": w, "signal": s, "cases": len(ps), "patients": ps, "next": "Review with the ward; consider an outbreak note"}
            for (w, s), ps in sorted(groups.items(), key=lambda kv: -len(kv[1])) if len(ps) >= 2]


@tool("nursing.handover_status", Tier.T0)
def handover_status(ctx) -> list[dict]:
    """For each ward: patients in beds and handover notes written for them in the last 12 hours."""
    since = datetime.now(timezone.utc) - timedelta(hours=12)
    wards: dict[str, dict] = {}
    for e in ctx.select(select(Encounter).where(Encounter.status != "discharged", Encounter.bed_id.is_not(None))):
        bed = ctx.get(Bed, e.bed_id)
        w = wards.setdefault(bed.ward, {"ward": bed.ward, "patients": 0, "handed_over": 0, "signed": 0})
        w["patients"] += 1
        notes = ctx.select(select(ClinicalNote).where(ClinicalNote.encounter_id == e.id, ClinicalNote.kind == "handover",
                                                      ClinicalNote.created_at >= since))
        if notes:
            w["handed_over"] += 1
            w["signed"] += any(n.status == "signed" for n in notes)
    for w in wards.values():
        w["missing"] = w["patients"] - w["handed_over"]
    return sorted(wards.values(), key=lambda w: -w["missing"])
