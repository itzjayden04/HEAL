"""Liaison chat and the case folder view (folder = visit, branches = documents, leaves = items)."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import actor
from app.db import get_db
from app.liaison import router as liaison
from app.models import Approval, AuditLog, Bed, Encounter, LiaisonMessage, LiaisonRequest, LiaisonThread, Patient, Task

router = APIRouter(tags=["liaison"])


class ThreadIn(BaseModel):
    role: str | None = None  # administrators can chat from the workspace they are viewing


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


def _msg(m: LiaisonMessage) -> dict:
    return {"id": m.id, "author": m.author, "text": m.text, "data": m.data or {}, "created_at": m.created_at}


def _thread(db: Session, t: LiaisonThread) -> dict:
    msgs = db.scalars(select(LiaisonMessage).where(LiaisonMessage.thread_id == t.id).order_by(LiaisonMessage.id)).all()
    return {"id": t.id, "role": t.role, "user_name": t.user_name, "focus_encounter_id": t.focus_encounter_id,
            "pending": t.pending, "messages": [_msg(m) for m in msgs]}


@router.post("/liaison/threads", status_code=201)
def create_thread(body: ThreadIn, db: Session = Depends(get_db)):
    name, role = actor(body.role)
    return _thread(db, liaison.new_thread(db, role, name))


@router.get("/liaison/threads/{thread_id}")
def get_thread(thread_id: str, db: Session = Depends(get_db)):
    t = db.get(LiaisonThread, thread_id)
    if t is None:
        raise HTTPException(404, "Conversation not found")
    return _thread(db, t)


@router.post("/liaison/threads/{thread_id}/messages")
def send_message(thread_id: str, body: MessageIn, db: Session = Depends(get_db)):
    t = db.get(LiaisonThread, thread_id)
    if t is None:
        raise HTTPException(404, "Conversation not found")
    reply = liaison.chat(db, t, body.text)
    return {"reply": _msg(reply), "focus_encounter_id": t.focus_encounter_id, "pending": t.pending}


# ---------------------------------------------------------------- case folder
BRANCHES = [
    ("intake", "Intake", "assignment_ind"),
    ("triage", "Triage", "monitor_heart"),
    ("imaging", "Imaging", "radiology"),
    ("medication", "Medication", "medication"),
    ("orders", "Tests and blood", "science"),
    ("notes", "Notes and documents", "description"),
    ("tasks", "Tasks and hand-offs", "checklist"),
    ("liaison", "Liaison requests", "hub"),
]


@router.get("/encounters/{encounter_id}/folder")
def case_folder(encounter_id: int, db: Session = Depends(get_db)):
    enc = db.get(Encounter, encounter_id)
    if enc is None:
        raise HTTPException(404, "Encounter not found")
    p = db.get(Patient, enc.patient_id)
    leaves: dict[str, list[dict]] = {k: [] for k, _, _ in BRANCHES}

    reg = db.scalar(select(AuditLog).where(AuditLog.entity == "patient", AuditLog.entity_id == p.id,
                                           AuditLog.action == "patient.registered"))
    leaves["intake"].append({"kind": "registration", "id": f"enc-{enc.id}", "title": f"{enc.encounter_type} visit opened",
                             "detail": enc.chief_complaint, "status": "done", "tier": "T1",
                             "by": reg.actor if reg else None, "at": enc.arrived_at})
    if enc.bed_id:
        b = db.get(Bed, enc.bed_id)
        leaves["intake"].append({"kind": "bed", "id": f"bed-{enc.bed_id}", "title": f"Bed {b.label}", "detail": b.ward,
                                 "status": "done", "tier": "T1", "at": enc.updated_at})
    if enc.vitals:
        leaves["triage"].append({"kind": "vitals", "id": f"vitals-{enc.id}", "title": "Vitals recorded",
                                 "detail": ", ".join(f"{k.upper()} {v}" for k, v in enc.vitals.items()),
                                 "status": "done", "tier": "T1", "at": enc.updated_at})

    branch_for = {"triage_level": "triage", "imaging_order": "imaging", "medication_order": "medication",
                  "report_draft": "imaging", "bed_assignment": "intake", "lab_order": "orders", "blood_request": "orders"}
    for a in db.scalars(select(Approval).where(Approval.encounter_id == enc.id).order_by(Approval.created_at)):
        pl = a.payload or {}
        title = {"triage_level": f"Triage level {pl.get('level')}", "imaging_order": pl.get("study") or "Imaging",
                 "medication_order": f"{pl.get('drug')} {pl.get('dose') or ''} {pl.get('unit') or ''}".strip(),
                 "report_draft": f"Report draft: {pl.get('study')}", "bed_assignment": f"Bed {pl.get('bed')} ({pl.get('ward')})",
                 }.get(a.action) or pl.get("title") or a.action.replace("_", " ").capitalize()
        status = a.status
        if a.action == "medication_order" and pl.get("verified_by"):
            status = "verified"
        if a.action == "imaging_order" and pl.get("report"):
            status = "reported"
        leaves[branch_for.get(a.action, "notes" if pl.get("kit") else "tasks")].append({
            "kind": "approval", "id": f"apr-{a.id}", "ref": a.id, "title": title, "detail": a.rationale,
            "status": status, "tier": "T2", "by": a.decided_by or a.requested_by_agent, "at": a.decided_at or a.created_at,
            "flag": bool(pl.get("contraindicated")),
        })
    from app.models import ClinicalNote

    for n in db.scalars(select(ClinicalNote).where(ClinicalNote.encounter_id == enc.id).order_by(ClinicalNote.created_at)):
        leaves["notes"].append({"kind": "note", "id": f"note-{n.id}", "ref": n.id, "title": n.title, "detail": n.body[:160],
                                "status": n.status, "tier": "T1", "by": n.signed_by or n.drafted_by_agent, "at": n.signed_at or n.created_at})
    for t in db.scalars(select(Task).where(Task.encounter_id == enc.id).order_by(Task.id)):
        leaves["tasks"].append({"kind": "task", "id": f"task-{t.id}", "ref": t.id, "title": t.title,
                                "detail": (t.assigned_role or t.assigned_agent or "").replace("_", " "),
                                "status": t.status, "tier": t.tier, "at": t.updated_at})
    for r in db.scalars(select(LiaisonRequest).where(LiaisonRequest.encounter_id == enc.id).order_by(LiaisonRequest.created_at)):
        leaves["liaison"].append({"kind": "request", "id": r.id, "ref": r.id, "title": r.text, "detail": r.summary,
                                  "status": r.status, "tier": r.tier, "at": r.created_at})

    return {
        "root": {"encounter_id": enc.id, "patient_id": p.id, "mrn": p.mrn, "name": p.full_name, "status": enc.status,
                 "department": enc.department, "arrived_at": enc.arrived_at, "complaint": enc.chief_complaint},
        "branches": [{"key": k, "label": label, "icon": icon, "leaves": leaves[k]} for k, label, icon in BRANCHES],
    }
