from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit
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
    TaskOut,
)

router = APIRouter(tags=["clinical"])


@router.get("/patients", response_model=list[PatientOut])
def list_patients(db: Session = Depends(get_db)):
    return db.scalars(select(Patient).order_by(Patient.id)).all()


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
    if body.role != a.required_role:
        raise HTTPException(403, f"Only a {a.required_role} can decide this approval")
    if decision == "approved" and a.payload.get("contraindicated"):
        raise HTTPException(409, "Cannot approve a contraindicated suggestion")

    a.status = decision
    a.decided_by = body.decided_by
    a.decided_at = datetime.now(timezone.utc)
    a.decision_note = body.note
    audit.record(db, actor=body.decided_by, actor_type="human", role=body.role, action=f"approval.{decision}",
                 entity="approval", entity_id=a.id, tier=Tier.T2.value, details={"note": body.note})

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


@router.get("/audit", response_model=list[AuditOut])
def list_audit(limit: int = Query(100, le=500), db: Session = Depends(get_db)):
    return db.scalars(select(AuditLog).order_by(AuditLog.ts.desc(), AuditLog.id.desc()).limit(limit)).all()
