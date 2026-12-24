"""Agent tools. Import this module once so the tools register themselves."""

from datetime import date

from sqlalchemy import func, select

from app.autonomy import tool
from app.dosing import allergy_status, compute_dose
from app.llm import get_llm
from app.models import Bed, Encounter, FormularyDrug, Patient, Task, Tier
from app.stay import ED_WARDS


# ---------- T0: read ----------
@tool("beds.free", Tier.T0)
def free_beds(ctx, ward: str | None = None) -> list[dict]:
    stmt = select(Bed).where(Bed.status == "free")
    if ward:
        stmt = stmt.where(Bed.ward == ward)
    return [{"id": b.id, "label": b.label, "ward": b.ward, "bed_type": b.bed_type} for b in ctx.select(stmt)]


@tool("patients.lookup", Tier.T0)
def lookup_patient(ctx, patient_id: int) -> dict:
    p = ctx.get(Patient, patient_id)
    if p is None:
        raise ValueError(f"No patient {patient_id}.")
    enc = ctx.select(select(Encounter).where(Encounter.patient_id == p.id, Encounter.status != "discharged")
                     .order_by(Encounter.arrived_at.desc()))
    e = enc[0] if enc else None
    return {
        "patient_id": p.id, "mrn": p.mrn, "name": p.full_name, "allergies": p.allergies or [],
        "weight_kg": p.weight_kg, "egfr": p.egfr,
        "encounter": e and {"id": e.id, "status": e.status, "department": e.department, "triage_level": e.triage_level,
                            "complaint": e.chief_complaint, "vitals": e.vitals or {}, "bed_id": e.bed_id},
    }


# ---------- T1: paperwork ----------
@tool("reception.register", Tier.T1)
def register_patient(ctx, full_name: str, age: int, chief_complaint: str, sex: str = "X",
                     weight_kg: float | None = None, allergies: list[str] | None = None) -> dict:
    """Open a new case folder: patient record plus an ED encounter in the waiting queue. Paperwork only."""
    if not 0 <= int(age) <= 120:
        raise ValueError(f"Age {age} looks wrong.")
    today = date.today()
    try:
        dob = today.replace(year=today.year - int(age))
    except ValueError:  # 29 Feb
        dob = today.replace(year=today.year - int(age), day=28)
    n = (ctx.db.scalar(select(func.count()).select_from(Patient)) or 0) + 1001
    p = Patient(mrn=f"HEAL-{n}", full_name=full_name.strip(), date_of_birth=dob, sex=(sex or "X")[:1].upper(),
                weight_kg=weight_kg, allergies=[a.strip().lower() for a in allergies or [] if a.strip()],
                notes=f"Registered from Chat. Age given as {age}; date of birth is approximate.")
    ctx.db.add(p)
    ctx.db.flush()
    enc = Encounter(patient_id=p.id, encounter_type="ED", department="ed", status="waiting",
                    chief_complaint=chief_complaint.strip())
    ctx.db.add(enc)
    ctx.db.flush()
    return {"patient_id": p.id, "encounter_id": enc.id, "mrn": p.mrn}



@tool("tasks.create", Tier.T1)
def create_task(ctx, title: str, department: str, encounter_id: int | None = None,
                assigned_role: str | None = None, depends_on: list[int] | None = None) -> dict:
    task = Task(title=title, department=department, encounter_id=encounter_id, assigned_role=assigned_role,
                assigned_agent=ctx.agent.name, depends_on=depends_on or [], tier=Tier.T1.value)
    ctx.db.add(task)
    ctx.db.flush()
    return {"task_id": task.id}


# ---------- T2: suggest, a human confirms ----------
@tool("pharmacy.suggest_dose", Tier.T2, approver_role="ed_physician")
def suggest_dose(ctx, patient_id: int, drug_name: str, encounter_id: int | None = None) -> dict:
    patient = ctx.get(Patient, patient_id)
    if patient is None:
        raise ValueError(f"No patient {patient_id}.")
    drug = ctx.select(select(FormularyDrug).where(FormularyDrug.name == drug_name))
    if not drug:
        raise ValueError(f"'{drug_name}' is not in the formulary.")
    result = compute_dose(drug[0], patient)

    # The LLM only explains the deterministic result. It never sees a chance to change it.
    from app import knowledge

    system, refs = knowledge.ground(
        "You are a clinical pharmacist assistant. Explain the dose calculation below in 2-3 plain "
        "sentences for a doctor. Do not change or suggest any numbers.",
        f"{drug_name} dose dosing " + " ".join(result.warnings), role="pharmacist", k=3)
    rationale = get_llm().complete(system=system, user="\n".join([*result.steps, *result.warnings]))
    approval = ctx.propose(
        action="medication_order",
        payload=result.as_dict(),
        rationale=rationale,
        patient_id=patient_id,
        encounter_id=encounter_id,
    )
    return {"approval_id": approval.id, **result.as_dict(), "references": refs}


@tool("imaging.suggest_order", Tier.T2, approver_role="ed_physician")
def suggest_imaging(ctx, encounter_id: int, study: str, reason: str) -> dict:
    enc = ctx.get(Encounter, encounter_id)
    if enc is None:
        raise ValueError(f"No encounter {encounter_id}.")
    approval = ctx.propose(
        action="imaging_order",
        payload={"study": study, "reason": reason},
        rationale=reason,
        patient_id=enc.patient_id,
        encounter_id=encounter_id,
    )
    return {"approval_id": approval.id}


def triage_score(v: dict) -> tuple[int, int, list[str]]:
    """Fixed NEWS2-style score from vitals, mapped to a triage level. Deterministic: the LLM never picks the level."""
    score, reasons = 0, []

    def add(points: int, why: str) -> None:
        nonlocal score
        if points:
            score += points
            reasons.append(f"{why} (+{points})")

    rr, spo2, sbp, hr, temp, gcs = (v.get(k) for k in ("rr", "spo2", "sbp", "hr", "temp", "gcs"))
    if rr is not None:
        add(3 if rr <= 8 or rr >= 25 else 2 if rr >= 21 else 1 if rr <= 11 else 0, f"Resp rate {rr}")
    if spo2 is not None:
        add(3 if spo2 <= 91 else 2 if spo2 <= 93 else 1 if spo2 <= 95 else 0, f"SpO2 {spo2}%")
    if sbp is not None:
        add(3 if sbp <= 90 or sbp >= 220 else 2 if sbp <= 100 else 1 if sbp <= 110 else 0, f"Systolic BP {sbp}")
    if hr is not None:
        add(3 if hr <= 40 or hr >= 131 else 2 if hr >= 111 else 1 if hr <= 50 or hr >= 91 else 0, f"Heart rate {hr}")
    if temp is not None:
        add(3 if temp <= 35 else 2 if temp >= 39.1 else 1 if temp <= 36 or temp >= 38.1 else 0, f"Temp {temp}")
    if gcs is not None and gcs < 15:
        add(3, f"GCS {gcs}")
    level = 1 if score >= 9 else 2 if score >= 7 else 3 if score >= 5 else 4 if score >= 1 else 5
    return score, level, reasons


@tool("ed.suggest_triage", Tier.T2, approver_role="ed_nurse")
def suggest_triage(ctx, encounter_id: int) -> dict:
    enc = ctx.get(Encounter, encounter_id)
    if enc is None:
        raise ValueError(f"No encounter {encounter_id}.")
    if not enc.vitals:
        raise ValueError("Record vitals before asking for a triage suggestion.")
    score, level, reasons = triage_score(enc.vitals)
    from app import knowledge

    system, refs = knowledge.ground(
        "You are an ED triage assistant. In 2 plain sentences, explain why this early warning score "
        "suggests this triage level. Do not change the level or the score. If the complaint is one that is "
        "up-triaged regardless of vitals, say so so the nurse can consider it.",
        f"triage {enc.chief_complaint or ''}", role="ed_nurse", k=3)
    rationale = get_llm().complete(
        system=system,
        user=f"Complaint: {enc.chief_complaint}. Score {score}, level {level}. Points: {'; '.join(reasons) or 'none'}.",
    )
    approval = ctx.propose(
        action="triage_level",
        payload={"level": level, "score": score, "reasons": reasons, "vitals": enc.vitals},
        rationale=rationale,
        patient_id=enc.patient_id,
        encounter_id=encounter_id,
    )
    return {"approval_id": approval.id, "level": level, "score": score, "references": refs}


# ---------- drafting helpers ----------
def _patient_line(p: Patient) -> str:
    from app.precision import age_years  # counted by the birthday, not days // 365

    age = age_years(p.date_of_birth) if p.date_of_birth else "?"
    # Never "none known": nobody asked and nothing to report are different facts, and the model writes this
    # line straight into notes and referrals.
    allergies = {"recorded": ", ".join(p.allergies or []),
                 "none_confirmed": "no known allergies, confirmed with the patient",
                 "not_confirmed": "not confirmed with the patient yet"}[allergy_status(p)]
    return f"{p.full_name}, {age}{p.sex}, {p.mrn}. Weight {p.weight_kg or '?'} kg, eGFR {p.egfr or '?'}. Allergies: {allergies}."


def _vitals_line(v: dict) -> str:
    names = {"hr": "HR", "sbp": "SBP", "dbp": "DBP", "rr": "RR", "spo2": "SpO2", "temp": "Temp", "pain": "Pain", "gcs": "GCS"}
    return ", ".join(f"{names.get(k, k)} {v[k]}" for k in names if v.get(k) is not None) or "not recorded"


def _draft(system: str, facts: str, fallback: str, max_tokens: int = 500, *, topic: str | None = None,
           sources: list | None = None) -> str:
    """The LLM only words the facts it is given. Offline, a plain template is used instead.

    Every draft reads the shared knowledge base first (app/knowledge.py): the best passages for `topic` (or the
    facts) go into the prompt as reference, never as facts. The passages used are added to `sources`."""
    from app import knowledge

    system = (system + " Use only the facts given. If a fact is missing write 'not documented'. "
              "No diagnosis or drug doses that are not in the facts.")
    system, used = knowledge.ground(system, f"{system[:200]} {topic or facts[:600]}", k=3)
    if sources is not None:
        sources.extend(used)
    text = get_llm().complete(system=system, user=facts, max_tokens=max_tokens)
    return fallback if text.startswith("(Offline draft") else text.strip()


def _note(ctx, encounter_id: int, kind: str, title: str, body: str) -> dict:
    from app.models import ClinicalNote

    n = ClinicalNote(encounter_id=encounter_id, kind=kind, title=title, body=body, drafted_by_agent=ctx.agent.name,
                     requested_by=ctx.agent_for, status="draft")
    ctx.db.add(n)
    ctx.db.flush()
    return {"note_id": n.id, "title": title, "body": body}


def _enc(ctx, encounter_id: int) -> tuple[Encounter, Patient]:
    enc = ctx.get(Encounter, encounter_id)
    if enc is None:
        raise ValueError(f"No visit {encounter_id}.")
    return enc, ctx.get(Patient, enc.patient_id)


# ---------- reception ----------
@tool("reception.queue", Tier.T1)
def queue_returning(ctx, patient_id: int, chief_complaint: str) -> dict:
    """Open a new ED visit for a patient who is already on file."""
    p = ctx.get(Patient, patient_id)
    if p is None:
        raise ValueError(f"No patient {patient_id}.")
    open_visit = ctx.select(select(Encounter).where(Encounter.patient_id == p.id, Encounter.status != "discharged"))
    if open_visit:
        raise ValueError(f"{p.full_name} already has an open visit.")
    enc = Encounter(patient_id=p.id, encounter_type="ED", department="ed", status="waiting", chief_complaint=chief_complaint.strip())
    ctx.db.add(enc)
    ctx.db.flush()
    return {"encounter_id": enc.id, "patient_id": p.id}


# ---------- ED ----------
@tool("ed.triage_note", Tier.T1)
def triage_note(ctx, encounter_id: int) -> dict:
    enc, p = _enc(ctx, encounter_id)
    score, level, reasons = triage_score(enc.vitals or {})
    facts = (f"Patient: {_patient_line(p)}\nComplaint: {enc.chief_complaint}\nVitals: {_vitals_line(enc.vitals or {})}\n"
             f"Early warning score {score}" + (f" ({'; '.join(reasons)})" if reasons else "") +
             (f"; triage level {enc.triage_level} confirmed" if enc.triage_level else "; triage level not yet confirmed"))
    fallback = f"TRIAGE NOTE\n{facts}\nPlan: for clinician review."
    body = _draft("You are an ED triage nurse assistant. Write a short triage note (4-6 lines).", facts, fallback)
    return _note(ctx, enc.id, "triage_note", f"Triage note: {p.full_name}", body)


@tool("ed.scribe", Tier.T1)
def scribe_note(ctx, encounter_id: int, dictation: str = "") -> dict:
    """Turn the clinician's own words into a structured note (history, examination, assessment, plan)."""
    enc, p = _enc(ctx, encounter_id)
    facts = (f"Patient: {_patient_line(p)}\nComplaint: {enc.chief_complaint}\nVitals: {_vitals_line(enc.vitals or {})}\n"
             f"Clinician dictation: {dictation or 'none'}")
    fallback = (f"HISTORY: {enc.chief_complaint}. {dictation}\nEXAMINATION: vitals {_vitals_line(enc.vitals or {})}.\n"
                "ASSESSMENT: not documented.\nPLAN: not documented.")
    body = _draft("You are a clinical scribe. Write HISTORY, EXAMINATION, ASSESSMENT and PLAN headings from the "
                  "dictation. Keep the clinician's words; never add findings.", facts, fallback, 700)
    return _note(ctx, enc.id, "scribe_note", f"ED note: {p.full_name}", body)


# ---------- radiology ----------
@tool("radiology.draft_report", Tier.T2, approver_role="radiologist")
def draft_report(ctx, imaging_approval_id: int, observations: str) -> dict:
    """Structure the radiologist's own observations into findings and impression. The radiologist signs it."""
    from app.models import Approval

    order = ctx.get(Approval, imaging_approval_id)
    if order is None or order.action != "imaging_order" or order.status != "approved":
        raise ValueError("Pick an imaging order a physician has approved.")
    if (order.payload or {}).get("report"):
        raise ValueError("That study is already reported.")
    study = order.payload.get("study")
    facts = f"Study: {study}. Clinical question: {order.payload.get('reason')}. Radiologist's observations: {observations}"
    text = _draft("You are a radiology reporting assistant. Return two sections, 'FINDINGS:' and 'IMPRESSION:', "
                  "built only from the radiologist's observations.", facts,
                  f"FINDINGS: {observations}\nIMPRESSION: see findings.")
    findings, _, impression = text.partition("IMPRESSION:")
    approval = ctx.propose(action="report_draft", payload={
        "study": study, "imaging_approval_id": order.id,
        "findings": findings.replace("FINDINGS:", "").strip(), "impression": impression.strip() or "See findings.",
    }, rationale=f"Draft report for {study}, from your observations.", patient_id=order.patient_id, encounter_id=order.encounter_id)
    return {"approval_id": approval.id}


# ---------- pharmacy ----------
@tool("pharmacy.verify_queue", Tier.T0)
def verify_queue(ctx) -> list[dict]:
    from app.models import Approval

    rows = ctx.select(select(Approval).where(Approval.action == "medication_order", Approval.status == "approved"))
    return [{"approval_id": a.id, "patient_id": a.patient_id, "drug": a.payload.get("drug"), "dose": a.payload.get("dose"),
             "unit": a.payload.get("unit")} for a in rows if not a.payload.get("verified_by")]


# ---------- ward ----------
@tool("ward.handover", Tier.T1)
def handover(ctx, encounter_id: int) -> dict:
    enc, p = _enc(ctx, encounter_id)
    open_tasks = ctx.db.scalars(select(Task).where(Task.encounter_id == enc.id, Task.status != "done")).all()
    facts = (f"Patient: {_patient_line(p)}\nReason: {enc.chief_complaint}\nStatus: {enc.status}, triage {enc.triage_level or 'n/a'}\n"
             f"Vitals: {_vitals_line(enc.vitals or {})}\nOpen tasks: {'; '.join(t.title for t in open_tasks) or 'none'}")
    fallback = (f"S: {p.full_name}, {enc.chief_complaint}.\nB: {_patient_line(p)}\nA: vitals {_vitals_line(enc.vitals or {})}.\n"
                f"R: {'; '.join(t.title for t in open_tasks) or 'no open tasks'}.")
    body = _draft("You are a ward nurse assistant. Write an SBAR handover (Situation, Background, Assessment, "
                  "Recommendation), one or two lines each.", facts, fallback)
    return _note(ctx, enc.id, "handover", f"Handover: {p.full_name}", body)


@tool("ward.suggest_bed", Tier.T2, approver_role="ward_nurse")
def suggest_bed(ctx, encounter_id: int, ward: str | None = None) -> dict:
    """Suggest a free bed. Isolation for infection risks, otherwise the requested ward. A nurse confirms."""
    enc, p = _enc(ctx, encounter_id)
    if enc.bed_id and enc.encounter_type == "inpatient":
        raise ValueError(f"{p.full_name} already has a ward bed.")
    text = (enc.chief_complaint or "").lower()
    want = "isolation" if any(w in text for w in ("tb", "tuberculosis", "covid", "measles", "chickenpox", "isolation")) else None
    stmt = select(Bed).where(Bed.status == "free", Bed.ward.not_in(ED_WARDS))
    if want:
        stmt = stmt.where(Bed.bed_type == want)
    elif ward:
        stmt = stmt.where(Bed.ward == ward)
    beds = ctx.select(stmt.order_by(Bed.ward, Bed.label))
    if not beds:
        raise ValueError("No matching free bed right now.")
    b = beds[0]
    why = "isolation needed for the presenting complaint" if want else f"first free bed in {b.ward}"
    approval = ctx.propose(action="bed_assignment", payload={"bed_id": b.id, "bed": b.label, "ward": b.ward, "why": why},
                           rationale=f"{b.label} in {b.ward}: {why}.", patient_id=p.id, encounter_id=enc.id)
    return {"approval_id": approval.id, "bed": b.label, "ward": b.ward}


@tool("discharge.summary", Tier.T1)
def discharge_summary(ctx, encounter_id: int) -> dict:
    from app.models import Approval

    enc, p = _enc(ctx, encounter_id)
    meds = ctx.select(select(Approval).where(Approval.encounter_id == enc.id, Approval.action == "medication_order",
                                             Approval.status == "approved"))
    scans = ctx.select(select(Approval).where(Approval.encounter_id == enc.id, Approval.action == "imaging_order"))
    med_list = "; ".join(f"{m.payload.get('drug')} {m.payload.get('dose')} {m.payload.get('unit')}" for m in meds) or "none recorded"
    scan_list = "; ".join(
        f"{x.payload.get('study')} ({(x.payload.get('report') or {}).get('impression', x.status)})" for x in scans) or "none"
    facts = f"Patient: {_patient_line(p)}\nPresented with: {enc.chief_complaint}\nMedicines given: {med_list}\nImaging: {scan_list}"
    fallback = f"DISCHARGE SUMMARY\n{facts}\nFollow-up: not documented."
    body = _draft("You are a discharge summary assistant. Write: reason for admission, what was done, medicines, "
                  "results, follow-up. Plain language a GP can read.", facts, fallback, 700)
    return _note(ctx, enc.id, "discharge_summary", f"Discharge summary: {p.full_name}", body)


# ---------- liaison ----------
@tool("liaison.route", Tier.T1)
def route_handoff(ctx, title: str, to_department: str, to_role: str | None = None, encounter_id: int | None = None,
                  after_task_id: int | None = None) -> dict:
    """Hand work to another team. With after_task_id, it waits until that task is done."""
    blocked = False
    if after_task_id:
        prev = ctx.get(Task, after_task_id)
        if prev is None:
            raise ValueError(f"No task {after_task_id}.")
        blocked = prev.status != "done"
    t = Task(title=title, department=to_department, encounter_id=encounter_id, assigned_role=to_role,
             assigned_agent=ctx.agent.name, depends_on=[after_task_id] if after_task_id else [],
             status="blocked" if blocked else "pending", tier=Tier.T1.value)
    ctx.db.add(t)
    ctx.db.flush()
    return {"task_id": t.id, "status": t.status}


from app import kit  # noqa: E402,F401  (registers the department tools built from app/hospital.py)
