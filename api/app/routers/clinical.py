from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import audit
from app.auth import actor
from app.db import get_db
from app.dosing import DosingError, compute_dose
from app.models import Approval, AuditLog, Bed, Encounter, FormularyDrug, Patient, Task, Tier
from app.schemas import (
    ApprovalOut,
    AuditOut,
    BedOut,
    DecisionIn,
    DrugOut,
    EncounterOut,
    PatientOut,
    RegisterIn,
    ReportIn,
    TaskPatch,
    VitalsIn,
    TaskOut,
)

router = APIRouter(tags=["clinical"])


@router.get("/patients", response_model=list[PatientOut])
def list_patients(db: Session = Depends(get_db)):
    return db.scalars(select(Patient).order_by(Patient.id)).all()


@router.post("/patients", response_model=EncounterOut, status_code=201)
def register_patient(body: RegisterIn, db: Session = Depends(get_db)):
    """Front desk registration by a human (T1 paperwork). Creates the patient and an ED encounter in the waiting queue."""
    next_no = (db.scalar(select(func.count()).select_from(Patient)) or 0) + 1001
    p = Patient(mrn=f"HEAL-{next_no}", full_name=body.full_name.strip(), date_of_birth=body.date_of_birth,
                sex=body.sex, weight_kg=body.weight_kg, allergies=[a.strip().lower() for a in body.allergies if a.strip()],
                phone=body.phone)
    db.add(p)
    db.flush()
    enc = Encounter(patient_id=p.id, encounter_type="ED", department="ed", status="waiting",
                    chief_complaint=body.chief_complaint.strip())
    db.add(enc)
    db.flush()
    who, role = actor()
    audit.record(db, actor=who, actor_type="human", role=role, action="patient.registered",
                 entity="patient", entity_id=p.id, tier=Tier.T1.value, details={"mrn": p.mrn, "encounter_id": enc.id})
    db.commit()
    return enc


@router.get("/patients/{patient_id}", response_model=PatientOut)
def get_patient(patient_id: int, db: Session = Depends(get_db)):
    p = db.get(Patient, patient_id)
    if p is None:
        raise HTTPException(404, "Patient not found")
    return p


@router.get("/encounters", response_model=list[EncounterOut])
def list_encounters(department: str | None = None, db: Session = Depends(get_db)):
    stmt = select(Encounter).where(Encounter.status != "discharged").order_by(Encounter.triage_level, Encounter.arrived_at)
    if department:
        stmt = stmt.where(Encounter.department == department)
    return db.scalars(stmt).all()


@router.post("/encounters/{encounter_id}/vitals", response_model=EncounterOut)
def record_vitals(encounter_id: int, body: VitalsIn, db: Session = Depends(get_db)):
    """A nurse records vitals (human, T1 paperwork)."""
    enc = db.get(Encounter, encounter_id)
    if enc is None:
        raise HTTPException(404, "Encounter not found")
    enc.vitals = {k: v for k, v in body.vitals.items() if v is not None}
    who, role = actor()
    audit.record(db, actor=who, actor_type="human", role=role, action="vitals.recorded",
                 entity="encounter", entity_id=enc.id, tier=Tier.T1.value, details=enc.vitals)
    db.commit()
    return enc


@router.get("/beds", response_model=list[BedOut])
def list_beds(ward: str | None = None, db: Session = Depends(get_db)):
    stmt = select(Bed).order_by(Bed.ward, Bed.label)
    if ward:
        stmt = stmt.where(Bed.ward == ward)
    return db.scalars(stmt).all()


@router.get("/tasks", response_model=list[TaskOut])
def list_tasks(role: str | None = None, db: Session = Depends(get_db)):
    stmt = select(Task).order_by(Task.id)
    if role:
        stmt = stmt.where(Task.assigned_role == role)
    return db.scalars(stmt).all()


TASK_STATUSES = {"pending", "in_progress", "done"}


@router.patch("/tasks/{task_id}", response_model=TaskOut)
def update_task(task_id: int, body: TaskPatch, db: Session = Depends(get_db)):
    """A human moves a task along. Finishing a task unblocks the tasks that were waiting on it."""
    t = db.get(Task, task_id)
    if t is None:
        raise HTTPException(404, "Task not found")
    if body.status not in TASK_STATUSES:
        raise HTTPException(422, f"Status must be one of {sorted(TASK_STATUSES)}")
    if t.status == "blocked":
        raise HTTPException(409, "This task is still waiting on another task")
    t.status = body.status
    who, role = actor(body.role)
    audit.record(db, actor=who, actor_type="human", role=role, action=f"task.{body.status}",
                 entity="task", entity_id=t.id, tier=Tier.T1.value, details={"title": t.title})
    if body.status == "done":
        db.flush()
        for waiting in db.scalars(select(Task).where(Task.status == "blocked", Task.depends_on.any(t.id))).all():
            deps = db.scalars(select(Task).where(Task.id.in_(waiting.depends_on))).all()
            if all(d.status == "done" for d in deps):
                waiting.status = "pending"
    db.commit()
    return t


@router.get("/formulary", response_model=list[DrugOut])
def list_formulary(db: Session = Depends(get_db)):
    return db.scalars(select(FormularyDrug).order_by(FormularyDrug.name)).all()


@router.get("/formulary/{drug_name}/dose")
def preview_dose(drug_name: str, patient_id: int, db: Session = Depends(get_db)):
    """Read-only dose preview. Creates nothing; ordering goes through the T2 tool."""
    drug = db.scalar(select(FormularyDrug).where(FormularyDrug.name == drug_name))
    patient = db.get(Patient, patient_id)
    if drug is None or patient is None:
        raise HTTPException(404, "Drug or patient not found")
    try:
        return compute_dose(drug, patient).as_dict()
    except DosingError as e:
        raise HTTPException(400, str(e)) from e


@router.get("/approvals", response_model=list[ApprovalOut])
def list_approvals(status: str | None = "pending", role: str | None = None, db: Session = Depends(get_db)):
    stmt = select(Approval).order_by(Approval.created_at.desc())
    if status:
        stmt = stmt.where(Approval.status == status)
    if role:
        stmt = stmt.where(Approval.required_role == role)
    return db.scalars(stmt).all()


def _decide(approval_id: int, body: DecisionIn, decision: str, db: Session) -> Approval:
    a = db.get(Approval, approval_id)
    if a is None:
        raise HTTPException(404, "Approval not found")
    if a.status != "pending":
        raise HTTPException(409, f"Already {a.status}")
    body.decided_by, body.role = actor(body.role)
    if body.role != a.required_role:
        raise HTTPException(403, f"Only a {a.required_role.replace('_', ' ')} can decide this approval")
    if decision == "approved" and a.payload.get("contraindicated"):
        raise HTTPException(409, "Cannot approve a contraindicated suggestion")

    a.status = decision
    a.decided_by = body.decided_by
    a.decided_at = datetime.now(timezone.utc)
    a.decision_note = body.note
    audit.record(db, actor=body.decided_by, actor_type="human", role=body.role, action=f"approval.{decision}",
                 entity="approval", entity_id=a.id, tier=Tier.T2.value, details={"note": body.note})

    if decision == "approved" and a.action == "triage_level" and a.encounter_id:
        enc = db.get(Encounter, a.encounter_id)
        enc.triage_level = a.payload["level"]
    if decision == "approved" and a.action == "medication_order":
        # The human's approval is what creates the follow-up work, not the agent.
        p = a.payload
        db.add(Task(encounter_id=a.encounter_id, title=f"Give {p['drug']} {p['dose']:g} {p['unit']} {p['route']}",
                    department="ward", assigned_role="ward_nurse", tier=Tier.T1.value, payload={"approval_id": a.id}))
    db.commit()
    return a


@router.post("/approvals/{approval_id}/approve", response_model=ApprovalOut)
def approve(approval_id: int, body: DecisionIn, db: Session = Depends(get_db)):
    return _decide(approval_id, body, "approved", db)


@router.post("/approvals/{approval_id}/reject", response_model=ApprovalOut)
def reject(approval_id: int, body: DecisionIn, db: Session = Depends(get_db)):
    return _decide(approval_id, body, "rejected", db)


@router.post("/approvals/{approval_id}/verify", response_model=ApprovalOut)
def verify_order(approval_id: int, body: DecisionIn, db: Session = Depends(get_db)):
    """Pharmacist verification of a medication order a physician already approved."""
    a = db.get(Approval, approval_id)
    if a is None or a.action != "medication_order" or a.status != "approved":
        raise HTTPException(409, "Only approved medication orders can be verified")
    body.decided_by, body.role = actor(body.role)
    if body.role != "pharmacist":
        raise HTTPException(403, "Only a pharmacist can verify an order")
    a.payload = {**a.payload, "verified_by": body.decided_by, "verified_at": datetime.now(timezone.utc).isoformat()}
    audit.record(db, actor=body.decided_by, actor_type="human", role=body.role, action="order.verified",
                 entity="approval", entity_id=a.id, tier=Tier.T1.value)
    db.commit()
    return a


@router.post("/approvals/{approval_id}/report", response_model=ApprovalOut)
def sign_report(approval_id: int, body: ReportIn, db: Session = Depends(get_db)):
    """A radiologist signs the report for an approved imaging order. Signing is human only."""
    a = db.get(Approval, approval_id)
    if a is None or a.action != "imaging_order" or a.status != "approved":
        raise HTTPException(409, "Only approved imaging orders can be reported")
    body.signed_by, body.role = actor(body.role)
    if body.role != "radiologist":
        raise HTTPException(403, "Only a radiologist can sign a report")
    a.payload = {**a.payload, "report": {"findings": body.findings, "impression": body.impression,
                 "signed_by": body.signed_by, "signed_at": datetime.now(timezone.utc).isoformat()}}
    audit.record(db, actor=body.signed_by, actor_type="human", role=body.role, action="report.signed",
                 entity="approval", entity_id=a.id, tier=Tier.T3.value)
    db.commit()
    return a


@router.get("/audit", response_model=list[AuditOut])
def list_audit(limit: int = Query(100, le=500), db: Session = Depends(get_db)):
    return db.scalars(select(AuditLog).order_by(AuditLog.ts.desc(), AuditLog.id.desc()).limit(limit)).all()
