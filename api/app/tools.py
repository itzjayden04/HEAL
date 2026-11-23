"""Agent tools. Import this module once so the tools register themselves."""

from datetime import date

from sqlalchemy import func, select

from app.autonomy import tool
from app.dosing import compute_dose
from app.llm import get_llm
from app.models import Bed, Encounter, FormularyDrug, Patient, Task, Tier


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
                notes=f"Registered from Liaison chat. Age given as {age}; date of birth is approximate.")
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
    rationale = get_llm().complete(
        system="You are a clinical pharmacist assistant. Explain the dose calculation below in 2-3 plain "
        "sentences for a doctor. Do not change or suggest any numbers.",
        user="\n".join([*result.steps, *result.warnings]),
    )
    approval = ctx.propose(
        action="medication_order",
        payload=result.as_dict(),
        rationale=rationale,
        patient_id=patient_id,
        encounter_id=encounter_id,
    )
    return {"approval_id": approval.id, **result.as_dict()}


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
    rationale = get_llm().complete(
        system="You are an ED triage assistant. In 2 plain sentences, explain why this early warning score "
        "suggests this triage level. Do not change the level or the score.",
        user=f"Complaint: {enc.chief_complaint}. Score {score}, level {level}. Points: {'; '.join(reasons) or 'none'}.",
    )
    approval = ctx.propose(
        action="triage_level",
        payload={"level": level, "score": score, "reasons": reasons, "vitals": enc.vitals},
        rationale=rationale,
        patient_id=enc.patient_id,
        encounter_id=encounter_id,
    )
    return {"approval_id": approval.id, "level": level, "score": score}
