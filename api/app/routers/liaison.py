"""Liaison chat and the case folder view (folder = visit, branches = documents, leaves = items)."""

import base64
import binascii

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import _current, actor
from app.db import get_db
from app.liaison import attachments as files
from app.liaison import router as liaison
from app.models import (Approval, AuditLog, Bed, ClinicalNote, Encounter, LiaisonMessage, LiaisonRequest, LiaisonThread,
                        Message, Patient, Task)

router = APIRouter(tags=["liaison"])


class ThreadIn(BaseModel):
    role: str | None = None  # administrators can chat from the workspace they are viewing


class AttachmentIn(BaseModel):
    """A file already read by POST /liaison/extract. Only its text comes back with the message."""
    name: str = Field(min_length=1, max_length=120)
    kind: str = Field(pattern="^(pdf|image|text)$")
    text: str = Field(default="", max_length=files.MAX_CHARS)


class MessageIn(BaseModel):
    text: str = Field(default="", max_length=2000)
    attachments: list[AttachmentIn] = Field(default_factory=list, max_length=3)
    answer: dict | None = None  # what the person picked or filled in a frame in the chat

    @model_validator(mode="after")
    def _something(self):
        if not self.text.strip() and not self.attachments and not self.answer:
            raise ValueError("Write a message or attach a file")
        return self


class FileIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    mime: str | None = Field(default=None, max_length=120)
    data: str = Field(min_length=1, max_length=files.MAX_BYTES * 4 // 3 + 16)  # base64


def _msg(m: LiaisonMessage) -> dict:
    return {"id": m.id, "author": m.author, "text": m.text, "data": m.data or {}, "created_at": m.created_at}


def _thread(db: Session, t: LiaisonThread) -> dict:
    msgs = db.scalars(select(LiaisonMessage).where(LiaisonMessage.thread_id == t.id).order_by(LiaisonMessage.id)).all()
    return {"id": t.id, "role": t.role, "user_name": t.user_name, "focus_encounter_id": t.focus_encounter_id,
            "pending": t.pending, "messages": [_msg(m) for m in msgs]}


def _me() -> tuple[int | None, str, str]:
    name, role = actor()
    user = _current.get()
    return (user.id if user else None), name, role


def _own(db: Session, thread_id: str) -> LiaisonThread:
    """Each person has their own chat. A conversation of someone else's is treated as not there."""
    t = db.get(LiaisonThread, thread_id)
    uid, name, _role = _me()
    if t is None or (t.user_id is not None and t.user_id != uid) or (t.user_id is None and t.user_name != name):
        raise HTTPException(404, "Conversation not found")
    return t


@router.post("/liaison/threads", status_code=201)
def create_thread(body: ThreadIn, db: Session = Depends(get_db)):
    name, role = actor(body.role)
    uid, _n, _r = _me()
    return _thread(db, liaison.new_thread(db, role, name, uid))


@router.get("/liaison/threads/mine")
def my_thread(db: Session = Depends(get_db)):
    """This person's latest conversation in the work type they are signed in as; a fresh one if there is none."""
    uid, name, role = _me()
    t = db.scalar(select(LiaisonThread).where(LiaisonThread.user_id == uid, LiaisonThread.role == role)
                  .order_by(LiaisonThread.created_at.desc()).limit(1))
    if t is None:
        t = liaison.new_thread(db, role, name, uid)
    return _thread(db, t)


@router.get("/liaison/threads/{thread_id}")
def get_thread(thread_id: str, db: Session = Depends(get_db)):
    return _thread(db, _own(db, thread_id))


@router.post("/liaison/threads/{thread_id}/messages")
def send_message(thread_id: str, body: MessageIn, db: Session = Depends(get_db)):
    t = _own(db, thread_id)
    reply = liaison.chat(db, t, body.text, [a.model_dump() for a in body.attachments], body.answer)
    return {"reply": _msg(reply), "focus_encounter_id": t.focus_encounter_id, "pending": t.pending}


def _live(db: Session, r: LiaisonRequest) -> tuple[str, str | None, dict | None]:
    """The request's status now, read from what it made: an approval gets signed, a task gets done, a note signed."""
    res = r.result or {}
    if res.get("approval_id"):
        a = db.get(Approval, res["approval_id"])
        if a is not None:
            return a.status, f"{a.decided_by} · {a.status}" if a.decided_by else "Waiting for sign-off", \
                {"view": "approvals", "label": "Open in approvals"}
    if res.get("task_id"):
        t = db.get(Task, res["task_id"])
        if t is not None:
            return ("todo" if t.status == "pending" else t.status), (t.assigned_role or t.assigned_agent or "").replace("_", " ") or None, \
                {"view": "tasks", "label": "Open in tasks"}
    if res.get("note_id"):
        n = db.get(ClinicalNote, res["note_id"])
        if n is not None:
            return n.status, n.signed_by, {"view": "patient", "param": str(r.patient_id or ""), "label": "Open the note"}
    if res.get("message_id"):
        m = db.get(Message, res["message_id"])
        if m is not None:
            return "sent", res.get("where"), {"view": "notifications", "label": "Open in notifications"}
    return r.status, None, ({"view": "patient", "param": str(r.patient_id), "label": "Open patient"} if r.patient_id else None)


@router.get("/liaison/activity")
def my_activity(limit: int = 60, db: Session = Depends(get_db)):
    """What this person asked Chat (Liaison in the code) to do, newest first, with each item's status as it stands now."""
    uid, name, _role = _me()
    q = (select(LiaisonRequest, LiaisonThread.role).join(LiaisonThread, LiaisonThread.id == LiaisonRequest.thread_id)
         .where((LiaisonThread.user_id == uid) | ((LiaisonThread.user_id.is_(None)) & (LiaisonThread.user_name == name)))
         .where(LiaisonRequest.status != "answered")  # a question that was answered lives on in the request it became
         .order_by(LiaisonRequest.created_at.desc()).limit(max(1, min(limit, 200))))
    names = {}
    out = []
    for r, role in db.execute(q).all():
        status, by, link = _live(db, r)
        if r.patient_id and r.patient_id not in names:
            p = db.get(Patient, r.patient_id)
            names[r.patient_id] = (p.full_name, p.mrn) if p else (None, None)
        pname, mrn = names.get(r.patient_id, (None, None))
        out.append({"id": r.id, "intent": r.intent, "label": liaison.INTENTS[r.intent].label if r.intent in liaison.INTENTS else r.intent,
                    "text": r.text, "summary": r.summary, "tier": r.tier, "status": status, "asked_status": r.status,
                    "by": by, "patient": pname, "mrn": mrn, "patient_id": r.patient_id, "encounter_id": r.encounter_id, "role": role,
                    "link": link, "created_at": r.created_at, "updated_at": r.updated_at})
    return {"items": out}


@router.post("/liaison/extract")
async def extract_file(body: FileIn):
    """Read a PDF, image or text file and return its text. Nothing is stored until the message is sent."""
    raw = body.data.split(",", 1)[1] if body.data.startswith("data:") else body.data
    try:
        data = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "That file didn't upload properly. Try again.")
    try:
        out = await run_in_threadpool(files.extract, body.name, body.mime, data)  # OCR blocks for a second or two
    except files.UnsupportedFile as e:
        raise HTTPException(415, str(e))
    return out.as_dict()


# ---------------------------------------------------------------- case folder
BRANCHES = [
    ("intake", "Intake", "assignment_ind"),
    ("triage", "Triage", "monitor_heart"),
    ("imaging", "Imaging", "radiology"),
    ("medication", "Medication", "medication"),
    ("orders", "Tests and blood", "science"),
    ("notes", "Notes and documents", "description"),
    ("tasks", "Tasks and hand-offs", "checklist"),
    ("liaison", "Chat requests", "forum"),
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
