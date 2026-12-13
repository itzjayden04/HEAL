import base64
import binascii
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import audit, messages, pgx, precision, timeline
from app.liaison import attachments as files
from app.auth import actor, me, require_admin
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
    TaskIn,
    TaskPatch,
    VitalsIn,
    TaskOut,
)

router = APIRouter(tags=["clinical"])


@router.get("/patients", response_model=list[PatientOut])
def list_patients(db: Session = Depends(get_db)):
    return db.scalars(select(Patient).order_by(Patient.id)).all()


REGISTERS = {"reception", "ed_nurse", "ed_physician", "ems_dispatcher", "admin"}


@router.post("/patients", response_model=EncounterOut, status_code=201)
def register_patient(body: RegisterIn, db: Session = Depends(get_db)):
    """Front desk registration by a human (T1 paperwork). Creates the patient and an ED encounter in the waiting queue.
    Reception and the ED register; an administrator can cover the front desk."""
    from app.auth import _current

    user = _current.get()
    if actor()[1] not in REGISTERS and not (user and user.role == "admin"):
        raise HTTPException(403, "Registration is done at the front desk")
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


class GenotypeIn(BaseModel):
    """A lab genotype report (PDF, photo or text file) as base64, like POST /liaison/extract."""
    name: str = Field(min_length=1, max_length=255)
    mime: str | None = Field(default=None, max_length=120)
    data: str = Field(min_length=1, max_length=files.MAX_BYTES * 4 // 3 + 16)


@router.post("/patients/{patient_id}/genotype")
async def record_genotype(patient_id: int, body: GenotypeIn, db: Session = Depends(get_db)):
    """Read gene results from a lab report and save them on the patient (T1, logged).

    Reading is deterministic (app/pgx.py patterns), so nothing is invented. Results then drive the gene check in
    Prescription: compare my plan. The report itself isn't stored; each result keeps the file name it came from."""
    p = db.get(Patient, patient_id)
    if p is None:
        raise HTTPException(404, "Patient not found")
    raw = body.data.split(",", 1)[1] if body.data.startswith("data:") else body.data
    try:
        data = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "That file didn't upload properly. Try again.")
    try:
        read = await run_in_threadpool(files.extract, body.name, body.mime, data)
    except files.UnsupportedFile as e:
        raise HTTPException(415, str(e))
    found = pgx.parse_report(read.text)
    if not found:
        raise HTTPException(422, "No gene results found in that report. HEAL reads lines like "
                                 "'HLA-B*15:02 Positive' or 'CYP2C19 *2/*2 Poor metabolizer'.")
    who, role = actor()
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    new = [{**r, "source": read.name, "recorded_by": who, "recorded_at": now} for r in found]
    p.pgx = pgx.merge(p.pgx, new)
    audit.record(db, actor=who, actor_type="human", role=role, action="patient.genotype_recorded",
                 entity="patient", entity_id=p.id, tier=Tier.T1.value,
                 details={"file": read.name, "results": [pgx.label(r) for r in found]})
    alert = _gene_alert(db, p, found, who)
    db.commit()
    return {"patient_id": p.id, "found": found, "pgx": p.pgx, "alerted": alert}


def _gene_alert(db: Session, p: Patient, found: list[dict], who: str | None) -> bool:
    """Tell the pharmacy team when a new result changes prescribing. Only for results that matter, so it isn't noise."""
    items = pgx.actionable(found)
    if not items:
        return False
    block = any(i["severity"] == "block" for i in items)
    try:
        messages.post(db, channel="department", target="pharmacy",
                      subject=f"Gene alert: {p.full_name} ({p.mrn})"[:200],
                      body=f"New gene result{'s' if len(items) > 1 else ''} recorded by {who or 'staff'}:\n" + pgx.alert_text(items),
                      priority="urgent" if block else "normal", sender=None, sender_role=None, patient_id=p.id)
    except ValueError:  # no pharmacy department in this hospital: the result is still saved and checked
        return False
    return True


@router.get("/patients/{patient_id}/precision")
def precision_card(patient_id: int, drug: str | None = Query(None, max_length=80), db: Session = Depends(get_db)):
    """Genes, risk and similar patients on one card (read only). Same card Liaison shows in chat."""
    try:
        return precision.build(db.get, lambda stmt: db.scalars(stmt).all(), patient_id, drug)
    except ValueError as e:
        raise HTTPException(404, str(e))


@router.get("/patients/{patient_id}/timeline")
def patient_timeline(patient_id: int, db: Session = Depends(get_db)):
    """Everything that happened to this patient in time order, across visits (read only)."""
    try:
        return timeline.build(db, patient_id)
    except ValueError as e:
        raise HTTPException(404, str(e))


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
PRIORITIES = {"routine", "urgent", "stat"}


def _can_edit(t: Task, role: str, who: str) -> bool:
    """The shared parts of a to-do (title, steps, note, due time, priority) belong to the team doing it and the
    person who asked for it. Everyone can star it or put it in their own My Day."""
    return role == "admin" or t.assigned_role == role or (t.payload or {}).get("requested_by") == who


def _personal(pl: dict, username: str, starred: bool | None, my_day, clear_my_day: bool) -> None:
    if starred is not None:
        by = [u for u in pl.get("starred_by", []) if u != username]
        pl["starred_by"] = by + [username] if starred else by
    if my_day is not None or clear_my_day:
        days = {u: d for u, d in (pl.get("my_day") or {}).items() if u != username}
        if my_day is not None and not clear_my_day:
            days[username] = my_day.isoformat()
        pl["my_day"] = days


@router.post("/tasks", response_model=TaskOut, status_code=201)
def create_task(body: TaskIn, db: Session = Depends(get_db)):
    """Quick add: a person writes a to-do for their own team, or sends one to another team (T1, audited)."""
    from app.hospital import ROLE_BY_NAME

    who, role = actor()
    target = body.assigned_role or role
    if target != "admin" and target not in ROLE_BY_NAME:
        raise HTTPException(422, "No such team")
    if body.priority not in PRIORITIES:
        raise HTTPException(422, f"Priority must be one of {sorted(PRIORITIES)}")
    if body.encounter_id is not None and db.get(Encounter, body.encounter_id) is None:
        raise HTTPException(404, "Visit not found")
    r = ROLE_BY_NAME.get(target)
    pl: dict = {"priority": body.priority, "requested_by": who, "from_tool": "task_list"}
    if body.note:
        pl["note"] = body.note.strip()
    if body.due_at:
        pl["due_at"] = body.due_at.isoformat()
    _personal(pl, me().username, body.starred or None, body.my_day, False)
    t = Task(title=body.title.strip(), department=r.dept if r else "admin", assigned_role=target,
             encounter_id=body.encounter_id, status="pending", tier=Tier.T1.value, depends_on=[], payload=pl)
    db.add(t)
    db.flush()
    audit.record(db, actor=who, actor_type="human", role=role, action="task.created", entity="task",
                 entity_id=t.id, tier=Tier.T1.value, details={"title": t.title, "for": target})
    db.commit()
    return t


@router.patch("/tasks/{task_id}", response_model=TaskOut)
def update_task(task_id: int, body: TaskPatch, db: Session = Depends(get_db)):
    """A human moves a task along or edits its to-do details. Finishing a task unblocks the tasks that were
    waiting on it. Star and My Day are kept per person."""
    t = db.get(Task, task_id)
    if t is None:
        raise HTTPException(404, "Task not found")
    who, role = actor(body.role)
    pl = dict(t.payload or {})
    _personal(pl, me().username, body.starred, body.my_day, body.clear_my_day)

    shared = {k: v for k, v in {"title": body.title, "priority": body.priority, "note": body.note,
                                "steps": body.steps, "due_at": body.due_at}.items() if v is not None}
    if body.clear_due:
        shared["due_at"] = None
    if shared:
        if not _can_edit(t, role, who):
            raise HTTPException(403, "Only the team doing this task, or the person who asked, can change it")
        if "priority" in shared and shared["priority"] not in PRIORITIES:
            raise HTTPException(422, f"Priority must be one of {sorted(PRIORITIES)}")
        if "title" in shared:
            t.title = shared.pop("title").strip()
        if "steps" in shared:
            shared["steps"] = [s.model_dump() for s in shared["steps"]]
        if "due_at" in shared and shared["due_at"] is not None:
            shared["due_at"] = shared["due_at"].isoformat()
        for k, v in shared.items():
            if v is None:
                pl.pop(k, None)
            else:
                pl[k] = v
        audit.record(db, actor=who, actor_type="human", role=role, action="task.edited", entity="task",
                     entity_id=t.id, tier=Tier.T1.value, details={"title": t.title, "changed": sorted(shared)})
    t.payload = pl  # a new dict, so the JSONB column is written

    if body.status is not None:
        if body.status not in TASK_STATUSES:
            raise HTTPException(422, f"Status must be one of {sorted(TASK_STATUSES)}")
        if t.status == "blocked":
            raise HTTPException(409, "This task is still waiting on another task")
        t.status = body.status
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


@router.get("/doctor/presentations")
def doctor_presentations():
    """The presentations, findings and diagnoses behind the doctors' diagnosis comparison (app/doctor.py)."""
    from app.doctor import FREQUENCIES, VITAL, presentations

    return {"presentations": presentations(), "vital_findings": list(VITAL), "frequencies": FREQUENCIES}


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
    if decision == "approved" and a.payload.get("kit") and a.payload.get("text"):
        # A department suggestion, once approved, files as a signed document in the visit's folder.
        from app.models import ClinicalNote

        db.add(ClinicalNote(encounter_id=a.encounter_id, department=a.payload.get("dept") or a.tool.split(".")[0], kind=a.tool.split(".", 1)[1],
                            title=a.payload.get("title") or a.action, body=a.payload["text"], drafted_by_agent=a.requested_by_agent,
                            status="signed", signed_by=body.decided_by, signed_at=datetime.now(timezone.utc)))
    if decision == "approved" and a.action == "report_draft":
        # Approving the draft IS the radiologist signing it: the signature is the human's, the words were drafted.
        order = db.get(Approval, a.payload["imaging_approval_id"])
        if order is None or order.payload.get("report"):
            raise HTTPException(409, "That study is already reported")
        order.payload = {**order.payload, "report": {"findings": a.payload["findings"], "impression": a.payload["impression"],
                         "signed_by": body.decided_by, "signed_at": datetime.now(timezone.utc).isoformat(), "draft_id": a.id}}
    if decision == "approved" and a.action == "bed_assignment" and a.encounter_id:
        bed = db.get(Bed, a.payload["bed_id"])
        if bed is None or bed.status != "free":
            raise HTTPException(409, "That bed is no longer free. Ask the Ward Agent for another.")
        enc = db.get(Encounter, a.encounter_id)
        if enc.bed_id:
            old = db.get(Bed, enc.bed_id)
            if old:
                old.status, old.patient_id = "cleaning", None
        bed.status, bed.patient_id = "occupied", enc.patient_id
        enc.bed_id, enc.department, enc.encounter_type, enc.status = bed.id, "ward", "inpatient", "admitted"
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


@router.get("/audit", response_model=list[AuditOut], dependencies=[Depends(require_admin)])
def list_audit(limit: int = Query(100, le=500), db: Session = Depends(get_db)):
    """The full, append-only audit log. Administrators only; everyone else has their activity log."""
    return db.scalars(select(AuditLog).order_by(AuditLog.ts.desc(), AuditLog.id.desc()).limit(limit)).all()


@router.get("/activity", response_model=list[AuditOut])
def list_activity(limit: int = Query(100, le=500), db: Session = Depends(get_db)):
    """What happened around you: your own actions, your work type's, your agents' tool calls, and your team's jobs.
    An administrator sees the whole hospital."""
    from sqlalchemy import and_, or_

    from app.models import RoleManifest

    who, role = actor()
    stmt = select(AuditLog).order_by(AuditLog.ts.desc(), AuditLog.id.desc()).limit(limit)
    if role != "admin":
        m = db.scalar(select(RoleManifest).where(RoleManifest.role == role))
        agents = [a for a in ((m.manifest or {}).get("agents", []) if m else []) if a != "liaison"]
        dept = m.department if m else None
        team_tasks = select(Task.id).where(or_(Task.assigned_role == role, Task.department == dept))
        stmt = stmt.where(or_(
            AuditLog.actor == who,
            AuditLog.role == role,
            and_(AuditLog.actor_type == "agent", AuditLog.actor.in_(agents or [""])),
            and_(AuditLog.entity == "task", AuditLog.entity_id.in_(team_tasks)),
        ))
    return db.scalars(stmt).all()


# ---------------------------------------------------------------- notes (drafted by agents, signed by people)
@router.get("/encounters/{encounter_id}/notes")
def list_notes(encounter_id: int, db: Session = Depends(get_db)):
    from app.models import ClinicalNote

    rows = db.scalars(select(ClinicalNote).where(ClinicalNote.encounter_id == encounter_id).order_by(ClinicalNote.created_at.desc()))
    return [_note_out(n) for n in rows]


@router.get("/notes")
def my_notes(status: str | None = None, db: Session = Depends(get_db)):
    """Documents your agent drafted for you, newest first. status=draft gives what still needs your signature."""
    from app.models import ClinicalNote

    who, _ = actor()
    stmt = select(ClinicalNote).where(ClinicalNote.requested_by == who).order_by(ClinicalNote.created_at.desc()).limit(100)
    if status:
        stmt = stmt.where(ClinicalNote.status == status)
    return [_note_out(n) for n in db.scalars(stmt)]


def _note_out(n) -> dict:
    return {"id": n.id, "encounter_id": n.encounter_id, "kind": n.kind, "title": n.title, "body": n.body,
            "department": n.department, "drafted_by_agent": n.drafted_by_agent, "requested_by": n.requested_by, "status": n.status,
            "signed_by": n.signed_by, "signed_at": n.signed_at, "created_at": n.created_at}


@router.post("/notes/{note_id}/sign")
def sign_note(note_id: int, body: dict | None = None, db: Session = Depends(get_db)):
    """A person reads the draft, edits it if needed, and signs. After that it cannot change."""
    from app.models import ClinicalNote

    n = db.get(ClinicalNote, note_id)
    if n is None:
        raise HTTPException(404, "Note not found")
    if n.status == "signed":
        raise HTTPException(409, "Already signed")
    who, role = actor()
    if body and isinstance(body.get("body"), str) and body["body"].strip():
        n.body = body["body"].strip()
    n.status, n.signed_by, n.signed_at = "signed", who, datetime.now(timezone.utc)
    audit.record(db, actor=who, actor_type="human", role=role, action="note.signed", entity="note", entity_id=n.id,
                 tier=Tier.T1.value, details={"kind": n.kind})
    db.commit()
    return _note_out(n)
