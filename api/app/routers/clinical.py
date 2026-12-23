import base64
import binascii
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import audit, messages, pgx, precision, stay, timeline
from app.liaison import attachments as files
from app.auth import actor, me, require_admin
from app.db import get_db
from app.dosing import DosingError, block_reasons, compute_dose
from app.models import Approval, AuditLog, Bed, Encounter, FormularyDrug, Message, Patient, Task, Tier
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
    VerifyIn,
    TaskOut,
)

router = APIRouter(tags=["clinical"])


@router.get("/patients", response_model=list[PatientOut])
def list_patients(db: Session = Depends(get_db)):
    return db.scalars(select(Patient).order_by(Patient.id)).all()


REGISTERS = {"reception", "ed_nurse", "ed_physician", "ems_dispatcher", "admin"}
VISIT_TYPES = ["ED", "Outpatient", "Inpatient", "Day case", "Maternity"]


@router.post("/patients", response_model=EncounterOut, status_code=201)
def register_patient(body: RegisterIn, db: Session = Depends(get_db)):
    """Front desk registration by a human (T1 paperwork). Creates the patient and an ED encounter in the waiting queue.
    Reception and the ED register; an administrator can cover the front desk."""
    from app.auth import _current

    user = _current.get()
    if actor()[1] not in REGISTERS and not (user and user.role == "admin"):
        raise HTTPException(403, "Registration is done at the front desk")
    from app.hospital import DEPARTMENTS

    if body.visit_type not in VISIT_TYPES:
        raise HTTPException(422, f"Visit type must be one of {', '.join(VISIT_TYPES)}")
    if body.department not in DEPARTMENTS:
        raise HTTPException(422, "Pick a department")
    next_no = (db.scalar(select(func.count()).select_from(Patient)) or 0) + 1001
    p = Patient(mrn=f"HEAL-{next_no}", full_name=body.full_name.strip(), date_of_birth=body.date_of_birth,
                sex=body.sex, weight_kg=body.weight_kg, allergies=[a.strip().lower() for a in body.allergies if a.strip()],
                phone=body.phone, profile={k: v for k, v in (body.profile or {}).items() if v not in (None, "", [])})
    db.add(p)
    db.flush()
    enc = Encounter(patient_id=p.id, encounter_type=body.visit_type, department=body.department,
                    status="admitted" if body.visit_type == "Inpatient" else "waiting",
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


@router.get("/pgx/alerts")
def gene_alerts(db: Session = Depends(get_db)):
    """Patients whose gene results change prescribing, most serious first, plus what HEAL has done about it (read only).

    Feeds the gene alert strip on the doctor's overview, the gene column in pharmacy verification and the impact
    numbers on the admin overview. Uses the same CPIC rules as the prescribing check (app/pgx.py)."""
    patients = [p for p in db.scalars(select(Patient)).all() if p.pgx]
    alerts = []
    for p in patients:
        items = pgx.actionable(p.pgx)
        if items:
            alerts.append({"patient_id": p.id, "name": p.full_name, "mrn": p.mrn, "items": items,
                           "block": any(i["severity"] == "block" for i in items)})
    alerts.sort(key=lambda a: (not a["block"], a["name"]))
    drafts = db.scalars(select(Approval).where(Approval.action == "medication_order")).all()
    flagged = [a for a in drafts if (a.payload or {}).get("contraindicated")]
    sent = db.scalar(select(func.count()).select_from(Message).where(Message.subject.like("Gene alert:%"))) or 0
    return {
        "alerts": alerts,
        "impact": {
            "genotyped": len(patients),
            "actionable": len(alerts),
            "pharmacy_alerts": sent,
            "unsafe_drafts_flagged": len(flagged),
            "unsafe_drafts_stopped": sum(1 for a in flagged if a.status == "rejected"),
        },
    }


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


class TriageIn(BaseModel):
    level: int = Field(ge=1, le=5)
    reason: str | None = Field(None, max_length=300)


TRIAGERS = {"ed_nurse", "ed_physician", "ems_dispatcher"}


@router.post("/encounters/{encounter_id}/triage", response_model=EncounterOut)
def set_triage(encounter_id: int, body: TriageIn, db: Session = Depends(get_db)):
    """The triage nurse (or ED doctor) sets the level themselves. The agent's score is advice, never the only choice."""
    enc = db.get(Encounter, encounter_id)
    if enc is None:
        raise HTTPException(404, "Encounter not found")
    who, role = actor()
    if role not in TRIAGERS:
        raise HTTPException(403, "Triage is set by the ED nurse or doctor")
    before = enc.triage_level
    enc.triage_level = body.level
    for a in db.scalars(select(Approval).where(Approval.encounter_id == enc.id, Approval.action == "triage_level",
                                               Approval.status == "pending")):
        a.status, a.decided_by, a.decided_at = "rejected", who, datetime.now(timezone.utc)
        a.decision_note = f"Level {body.level} set by hand" + (f": {body.reason}" if body.reason else "")
    audit.record(db, actor=who, actor_type="human", role=role, action="triage.set", entity="encounter", entity_id=enc.id,
                 tier=Tier.T1.value, details={"level": body.level, "from": before, "reason": body.reason})
    db.commit()
    return enc


@router.get("/beds", response_model=list[BedOut])
def list_beds(ward: str | None = None, db: Session = Depends(get_db)):
    stmt = select(Bed).order_by(Bed.ward, Bed.label)
    if ward:
        stmt = stmt.where(Bed.ward == ward)
    return db.scalars(stmt).all()


class BedPatch(BaseModel):
    status: str
    reason: str | None = Field(None, max_length=200)


BED_STATUSES = {"free", "cleaning", "blocked"}


@router.patch("/beds/{bed_id}", response_model=BedOut)
def update_bed(bed_id: int, body: BedPatch, db: Session = Depends(get_db)):
    """Change a bed from the bed board: mark it clean, send it for cleaning, take it out of service or bring it back.
    Housekeeping marks beds clean; the ward, bed management, reception and admin can do all of it."""
    b = db.get(Bed, bed_id)
    if b is None:
        raise HTTPException(404, "Bed not found")
    who, role = actor()
    if body.status not in BED_STATUSES:
        raise HTTPException(422, f"Status must be one of {sorted(BED_STATUSES)}")
    if b.status == "occupied" or (b.patient_id and b.status != "reserved"):
        raise HTTPException(409, "Move the patient out of this bed first")
    if role == "housekeeping":
        if not (b.status == "cleaning" and body.status == "free"):
            raise HTTPException(403, "Housekeeping marks beds clean")
    elif not stay.can_edit_stay(role):
        raise HTTPException(403, "Your work type can't change beds")
    if b.status == "reserved" and b.patient_id:
        for enc in db.scalars(select(Encounter).where(Encounter.patient_id == b.patient_id)):
            if (enc.stay or {}).get("reserved_bed_id") == b.id:
                s = dict(enc.stay)
                s.pop("reserved_bed_id")
                enc.stay = s
    before = b.status
    b.status, b.patient_id = body.status, None
    audit.record(db, actor=who, actor_type="human", role=role, action="bed.status", entity="bed", entity_id=b.id,
                 tier=Tier.T1.value, details={"bed": b.label, "from": before, "to": body.status, "reason": body.reason})
    if body.status == "free" and before == "cleaning":
        # The bed is clean: close the cleaning jobs for it, so nobody turns up to clean a clean bed.
        for job in db.scalars(select(Task).where(Task.assigned_role == "housekeeping", Task.status != "done",
                                                 Task.title.contains(f"{b.ward} {b.label}"))):
            _move(db, job, "done", who, role)
    if body.status == "cleaning" and before != "cleaning":
        stay.new_task(db, title=f"Clean {b.ward} {b.label}", role="housekeeping", encounter_id=None,
                      details=body.reason or "Sent for cleaning from the bed board.", requested_by=who,
                      requested_by_user=me().username, because="bed sent for cleaning")
    db.commit()
    return b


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
    pl: dict = {"priority": body.priority, "requested_by": who, "requested_by_user": me().username, "from_tool": "task_list"}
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
        _move(db, t, body.status, who, role)
    db.commit()
    return t


def _move(db: Session, t: Task, status: str, who: str, role: str) -> list[str]:
    """Move a task and do what follows: tell whoever asked, unlock the tasks waiting on it and tell their teams."""
    if status not in TASK_STATUSES:
        raise HTTPException(422, f"Status must be one of {sorted(TASK_STATUSES)}")
    if t.status == "blocked":
        raise HTTPException(409, "This task is still waiting on another task")
    if t.status == status:
        return []
    t.status = status
    audit.record(db, actor=who, actor_type="human", role=role, action=f"task.{status}",
                 entity="task", entity_id=t.id, tier=Tier.T1.value, details={"title": t.title})
    done = stay.task_moved(db, t, status, who=who)
    if status == "done":
        db.flush()
        for waiting in db.scalars(select(Task).where(Task.status == "blocked", Task.depends_on.any(t.id))).all():
            deps = db.scalars(select(Task).where(Task.id.in_(waiting.depends_on))).all()
            if all(d.status == "done" for d in deps):
                waiting.status = "pending"
                _, p = stay.patient_of(db, waiting.encounter_id)
                stay.notify_team(db, dept=waiting.department, subject=f"Ready to start: {waiting.title}"[:200],
                                 body=f"{t.title} is done, so this task is unlocked.", patient_id=p.id if p else None)
                done.append(f"Unlocked {waiting.title}")
    return done


# ---------------------------------------------------------------- doing a request: the receiving team's choices
class FulfilIn(BaseModel):
    answers: dict[str, Any] = {}
    stay: dict[str, Any] | None = None
    bed_id: int | None = None
    reserve_bed_id: int | None = None
    release_reserved: bool = False
    done: bool = False


@router.get("/tasks/{task_id}/fulfil")
def fulfil_form(task_id: int, db: Session = Depends(get_db)):
    """What the team doing this task decides: the request's own fields, then (with a patient) room, bed and services."""
    t = db.get(Task, task_id)
    if t is None:
        raise HTTPException(404, "Task not found")
    _, role = actor()
    tool = stay.task_tool(t)
    enc, _ = stay.patient_of(db, t.encounter_id)
    services = bool(enc) and stay.can_edit_stay(role) and tool != stay.MED_TASK  # a dose record is only about the dose
    fields = stay.fulfil_fields(tool)
    pl = t.payload or {}
    # What the asker already said (a 90-minute case, say) starts filled in; the receiving team can change any of it.
    asked = {f["name"]: pl["answers"][f["name"]] for f in fields if f["name"] in (pl.get("answers") or {})}
    return {"fields": fields, "answers": pl.get("fulfil") or asked, "kind": tool,
            "stay_fields": stay.fields(stay.STAY_SPEC) if services else [],
            "stay": enc.stay if enc else {}, "bed": services,
            "bed_for_later": tool in stay.BED_REQUESTS and tool != "beds.transfer_request",
            "fulfilled_by": (t.payload or {}).get("fulfilled_by"), "fulfilled_at": (t.payload or {}).get("fulfilled_at")}


@router.post("/tasks/{task_id}/fulfil")
def fulfil(task_id: int, body: FulfilIn, db: Session = Depends(get_db)):
    """Save what the receiving team chose, apply it to the patient's stay and beds, and set off what follows."""
    t = db.get(Task, task_id)
    if t is None:
        raise HTTPException(404, "Task not found")
    who, role = actor()
    username = me().username
    if not _can_edit(t, role, who):
        raise HTTPException(403, "Only the team doing this task can fill it in")
    if t.status == "blocked":
        raise HTTPException(409, "This task is still waiting on another task")
    tool = stay.task_tool(t)
    names = {f["name"] for f in stay.fulfil_fields(tool)}
    answers = {k: v for k, v in body.answers.items() if k in names and v not in (None, "", [])}
    enc, p = stay.patient_of(db, t.encounter_id)
    did: list[str] = []
    try:
        if enc and (body.stay is not None or body.bed_id or body.reserve_bed_id or body.release_reserved):
            if not stay.can_edit_stay(role):
                raise HTTPException(403, "Your work type can't change a patient's stay")
            if body.stay is not None:
                did += stay.apply_stay(db, enc, body.stay, who=who, username=username, role=role)
            if body.bed_id:
                did += stay.move_bed(db, enc, body.bed_id, who=who, username=username, role=role)
            if body.reserve_bed_id or body.release_reserved:
                did += stay.reserve_bed(db, enc, body.reserve_bed_id, who=who, role=role)
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    name = p.full_name if p else None
    if answers.get("send_a_porter_to_collect_the_patient") == "Yes" or answers.get("send_a_porter") == "Yes":
        dest = answers.get("theatre") or answers.get("ward") or "the new bed"
        at = answers.get("collect_at") or answers.get("start_time")
        stay.new_task(db, title=f"Take {name or 'the patient'} to {dest}" + (f" at {at}" if at else ""), role="porter",
                      encounter_id=t.encounter_id, priority=(t.payload or {}).get("priority", "routine"),
                      details=f"For: {t.title}.", requested_by=who, requested_by_user=username, because="booking")
        did.append("Porter booked")
    if tool == stay.MED_TASK and answers.get("outcome"):
        did += _record_dose(db, t, answers, who=who, role=role, username=username)
    pl = dict(t.payload or {})
    pl.update({"fulfil": answers, "fulfilled_by": who, "fulfilled_at": datetime.now(timezone.utc).isoformat()})
    t.payload = pl
    audit.record(db, actor=who, actor_type="human", role=role, action="task.fulfilled", entity="task", entity_id=t.id,
                 tier=Tier.T1.value, details={"title": t.title, "then": did})
    summary = "; ".join(f"{k.replace('_', ' ').capitalize()}: {', '.join(v) if isinstance(v, list) else v}"
                        for k, v in answers.items() if not k.startswith("_"))
    if pl.get("requested_by") and pl.get("requested_by") != who:
        if stay.notify_person(db, username=pl.get("requested_by_user"), display=pl.get("requested_by"),
                              subject=f"Booked: {t.title}"[:200] if tool in stay.BED_REQUESTS else f"Update: {t.title}"[:200],
                              body=(summary or "Details saved.") + (f"\n{'; '.join(did)}." if did else ""),
                              patient_id=p.id if p else None):
            did.append(f"{pl['requested_by']} told")
    if body.done:
        did += _move(db, t, "done", who, role)
    elif t.status == "pending":
        did += _move(db, t, "in_progress", who, role)
    db.commit()
    db.refresh(t)
    return {"task": TaskOut.model_validate(t).model_dump(mode="json"), "did": did}


def _record_dose(db: Session, t: Task, answers: dict, *, who: str, role: str, username: str) -> list[str]:
    """A dose given or not given goes on the record; a missed dose goes back to the prescriber."""
    a = db.get(Approval, (t.payload or {}).get("approval_id"))
    drug = (a.payload.get("drug") if a else None) or t.title
    given = answers["outcome"] != "Not given"
    audit.record(db, actor=who, actor_type="human", role=role, action="medication.given" if given else "medication.not_given",
                 entity="task", entity_id=t.id, tier=Tier.T1.value,
                 details={"drug": drug, "outcome": answers["outcome"], "reason": answers.get("reason_not_given"),
                          "time": answers.get("time_given"), "patient_id": a.patient_id if a else None})
    if given or a is None:
        return ["Dose recorded"]
    stay.notify_person(db, username=None, display=a.decided_by, subject=f"Dose not given: {drug}",
                       body=f"Reason: {answers.get('reason_not_given', 'not stated')}. Recorded by {who}.",
                       patient_id=a.patient_id, priority="urgent")
    return ["Missed dose recorded", f"{a.decided_by} told"]


# ---------------------------------------------------------------- stay, services and front-desk details
class StayIn(BaseModel):
    answers: dict[str, Any] = {}
    bed_id: int | None = None
    reserve_bed_id: int | None = None
    release_reserved: bool = False


@router.get("/stay/forms")
def stay_forms():
    """The forms for a patient's stay and services and their front-desk details (app/stay.py)."""
    _, role = actor()
    return {"stay": stay.fields(stay.STAY_SPEC), "profile": stay.fields(stay.PROFILE_SPEC), "visit_types": VISIT_TYPES,
            "can_edit_stay": stay.can_edit_stay(role), "can_edit_profile": stay.can_edit_profile(role),
            "can_see_patients": stay.can_see_patients(role)}


@router.patch("/encounters/{encounter_id}/stay", response_model=EncounterOut)
def update_stay(encounter_id: int, body: StayIn, db: Session = Depends(get_db)):
    enc = db.get(Encounter, encounter_id)
    if enc is None:
        raise HTTPException(404, "Visit not found")
    who, role = actor()
    if not stay.can_edit_stay(role):
        raise HTTPException(403, "Your work type can't change a patient's stay")
    try:
        if body.answers:
            stay.apply_stay(db, enc, body.answers, who=who, username=me().username, role=role)
        if body.bed_id:
            stay.move_bed(db, enc, body.bed_id, who=who, username=me().username, role=role)
        if body.reserve_bed_id or body.release_reserved:
            stay.reserve_bed(db, enc, body.reserve_bed_id, who=who, role=role)
    except ValueError as e:
        raise HTTPException(409, str(e)) from e
    db.commit()
    return enc


class DischargeIn(BaseModel):
    answers: dict[str, Any] = {}


@router.get("/discharge/form")
def discharge_form():
    return {"fields": stay.fields(stay.DISCHARGE_SPEC)}


@router.post("/encounters/{encounter_id}/discharge-plan")
def discharge_plan(encounter_id: int, body: DischargeIn, db: Session = Depends(get_db)):
    """Start or update a patient's discharge: steps, destination, transport, follow-up, equipment and teaching."""
    enc = db.get(Encounter, encounter_id)
    if enc is None:
        raise HTTPException(404, "Visit not found")
    who, role = actor()
    if not stay.can_edit_stay(role):
        raise HTTPException(403, "Discharges are planned by the ward and the doctors")
    did = stay.plan_discharge(db, enc, body.answers, who=who, username=me().username, role=role)
    db.commit()
    return {"encounter": EncounterOut.model_validate(enc).model_dump(mode="json"), "did": did}


class ProfileIn(BaseModel):
    answers: dict[str, Any] = {}


@router.patch("/patients/{patient_id}/profile", response_model=PatientOut)
def update_profile(patient_id: int, body: ProfileIn, db: Session = Depends(get_db)):
    p = db.get(Patient, patient_id)
    if p is None:
        raise HTTPException(404, "Patient not found")
    who, role = actor()
    if not stay.can_edit_profile(role):
        raise HTTPException(403, "Front-desk details are kept by reception, nursing and records")
    names = {f["name"] for f in stay.fields(stay.PROFILE_SPEC)}
    prof = dict(p.profile or {})
    for k, v in body.answers.items():
        if k not in names:
            continue
        if v in (None, "", []):
            prof.pop(k, None)
        else:
            prof[k] = v
    p.profile = prof
    if "phone" in body.answers:
        p.phone = body.answers.get("phone") or None
    audit.record(db, actor=who, actor_type="human", role=role, action="patient.profile_updated", entity="patient",
                 entity_id=p.id, tier=Tier.T1.value, details={"fields": sorted(k for k in body.answers if k in names)})
    db.commit()
    return p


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


def _unsafe_now(db: Session, a: Approval) -> list[str]:
    """Re-run the allergy, gene and kidney checks on today's record. A draft can be older than a result, or than the check."""
    drug = db.scalar(select(FormularyDrug).where(FormularyDrug.name == a.payload.get("drug")))
    patient = db.get(Patient, a.patient_id) if a.patient_id else None
    return block_reasons(drug, patient) if drug and patient else []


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
    if decision == "approved" and a.action == "medication_order" and (why := _unsafe_now(db, a)):
        # Still pending, so it can be rejected. Marking it blocked makes every screen show why; the dose is left as drafted.
        a.payload = {**a.payload, "contraindicated": True,
                     "warnings": why + [w for w in a.payload.get("warnings") or [] if w not in why]}
        audit.record(db, actor=body.decided_by, actor_type="human", role=body.role, action="approval.blocked",
                     entity="approval", entity_id=a.id, tier=Tier.T2.value, details={"reasons": why})
        db.commit()
        raise HTTPException(409, f"{a.payload.get('drug')} is not safe for this patient. {' '.join(why)} "
                                 "Reject it and choose another medicine.")

    ch = body.changes or {}
    if decision == "approved" and ch:
        if a.action == "triage_level" and "level" in ch:
            lvl = int(ch["level"])
            if lvl not in range(1, 6):
                raise HTTPException(422, "Triage level is 1 to 5")
            if lvl != a.payload.get("level"):
                a.payload = {**a.payload, "suggested_level": a.payload.get("level"), "level": lvl}
        elif a.action == "bed_assignment" and "bed_id" in ch:
            b = db.get(Bed, int(ch["bed_id"]))
            if b is None or b.status not in ("free", "cleaning"):
                raise HTTPException(409, "Pick a free bed, or one being cleaned")
            if b.id != a.payload.get("bed_id"):
                a.payload = {**a.payload, "suggested_bed_id": a.payload.get("bed_id"), "suggested_bed": a.payload.get("bed"),
                             "bed_id": b.id, "bed": b.label, "ward": b.ward}
    a.status = decision
    a.decided_by = body.decided_by
    a.decided_at = datetime.now(timezone.utc)
    a.decision_note = body.note
    audit.record(db, actor=body.decided_by, actor_type="human", role=body.role, action=f"approval.{decision}",
                 entity="approval", entity_id=a.id, tier=Tier.T2.value, details={"note": body.note, "changes": ch or None})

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
        if bed is None or bed.status not in ("free", "cleaning"):
            raise HTTPException(409, "That bed is no longer free. Pick another bed before approving.")
        enc = db.get(Encounter, a.encounter_id)
        # Same knock-on work as any bed move: the old bed is booked for cleaning, a still-dirty new bed gets an urgent clean.
        stay.move_bed(db, enc, bed.id, who=body.decided_by, username=me().username, role=body.role)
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


SUPPLY_FROM = ["Ward stock", "Main pharmacy", "ED satellite pharmacy", "Outpatient pharmacy", "Patient's own medicine"]
QUERY_REASONS = ["Dose", "Frequency", "Route", "Allergy or interaction", "Kidney or liver function", "Formulary, suggest another drug",
                 "Duplicate order"]


def _give_tasks(db: Session, a: Approval) -> list[Task]:
    return [t for t in db.scalars(select(Task).where(Task.encounter_id == a.encounter_id, Task.status != "done"))
            if (t.payload or {}).get("approval_id") == a.id]


@router.post("/approvals/{approval_id}/verify", response_model=ApprovalOut)
def verify_order(approval_id: int, body: VerifyIn, db: Session = Depends(get_db)):
    """Pharmacist verification of a medication order a physician already approved. The pharmacist chooses where it is
    supplied from, for how long, and records any intervention. The ward's "give" task learns it is ready."""
    a = db.get(Approval, approval_id)
    if a is None or a.action != "medication_order" or a.status != "approved":
        raise HTTPException(409, "Only approved medication orders can be verified")
    body.decided_by, body.role = actor(body.role)
    if body.role != "pharmacist":
        raise HTTPException(403, "Only a pharmacist can verify an order")
    if body.supply_from not in SUPPLY_FROM:
        raise HTTPException(422, f"Supply from must be one of {SUPPLY_FROM}")
    if why := _unsafe_now(db, a):
        # Approved before the result (or the check) existed. Hold the dose; the pharmacist can still query the prescriber.
        for t in _give_tasks(db, a):
            t.status = "blocked"
            t.payload = {**(t.payload or {}), "because": "safety check"}
        audit.record(db, actor=body.decided_by, actor_type="human", role=body.role, action="order.blocked",
                     entity="approval", entity_id=a.id, tier=Tier.T1.value, details={"reasons": why})
        db.commit()
        raise HTTPException(409, f"{a.payload.get('drug')} is not safe for this patient. {' '.join(why)} "
                                 "The dose is on hold. Query it with the prescriber.")
    pl = {k: v for k, v in a.payload.items() if k != "query"}
    a.payload = {**pl, "verified_by": body.decided_by, "verified_at": datetime.now(timezone.utc).isoformat(),
                 "supply_from": body.supply_from, "days": body.days, "interventions": body.interventions[:8], "verify_note": body.note}
    for t in _give_tasks(db, a):
        t.payload = {**(t.payload or {}), "verified": True, "supply_from": body.supply_from}
        if t.status == "blocked":
            t.status = "pending"
    stay.notify_team(db, dept="ward", subject=f"Verified: {a.payload.get('drug')}", patient_id=a.patient_id,
                     body=f"Supply from {body.supply_from}." + (f" Intervention: {', '.join(body.interventions)}." if body.interventions else ""))
    audit.record(db, actor=body.decided_by, actor_type="human", role=body.role, action="order.verified",
                 entity="approval", entity_id=a.id, tier=Tier.T1.value,
                 details={"supply_from": body.supply_from, "days": body.days, "interventions": body.interventions})
    db.commit()
    return a


class QueryIn(BaseModel):
    reasons: list[str] = Field(min_length=1)
    note: str | None = Field(None, max_length=500)


@router.post("/approvals/{approval_id}/query", response_model=ApprovalOut)
def query_order(approval_id: int, body: QueryIn, db: Session = Depends(get_db)):
    """The pharmacist sends the order back to the prescriber with a reason. The give task waits until it is sorted."""
    a = db.get(Approval, approval_id)
    if a is None or a.action != "medication_order" or a.status != "approved":
        raise HTTPException(409, "Only approved medication orders can be queried")
    who, role = actor()
    if role != "pharmacist":
        raise HTTPException(403, "Only a pharmacist can query an order")
    bad = [r for r in body.reasons if r not in QUERY_REASONS]
    if bad:
        raise HTTPException(422, f"Unknown reason: {bad[0]}")
    a.payload = {**a.payload, "query": {"reasons": body.reasons, "note": body.note, "by": who,
                                         "at": datetime.now(timezone.utc).isoformat()}}
    for t in _give_tasks(db, a):
        t.status = "blocked"
        t.payload = {**(t.payload or {}), "because": "pharmacy query"}
    drug = a.payload.get("drug")
    text = f"{', '.join(body.reasons)}." + (f" {body.note}" if body.note else "")
    stay.notify_person(db, username=None, display=a.decided_by, subject=f"Pharmacy query: {drug}", body=text,
                       patient_id=a.patient_id, priority="urgent")
    stay.new_task(db, title=f"Answer pharmacy query: {drug}", role=a.required_role, encounter_id=a.encounter_id,
                  priority="urgent", details=text, requested_by=who, requested_by_user=me().username, because="pharmacy query")
    audit.record(db, actor=who, actor_type="human", role=role, action="order.queried", entity="approval", entity_id=a.id,
                 tier=Tier.T1.value, details={"reasons": body.reasons, "note": body.note})
    db.commit()
    return a


@router.get("/pharmacy/choices")
def pharmacy_choices():
    return {"supply_from": SUPPLY_FROM, "query_reasons": QUERY_REASONS}


@router.post("/approvals/{approval_id}/report", response_model=ApprovalOut)
def sign_report(approval_id: int, body: ReportIn, db: Session = Depends(get_db)):
    """A radiologist signs the report for an approved imaging order. Signing is human only."""
    a = db.get(Approval, approval_id)
    if a is None or a.action != "imaging_order" or a.status != "approved":
        raise HTTPException(409, "Only approved imaging orders can be reported")
    body.signed_by, body.role = actor(body.role)
    if body.role != "radiologist":
        raise HTTPException(403, "Only a radiologist can sign a report")
    if body.result not in REPORT_RESULTS:
        raise HTTPException(422, f"Result must be one of {REPORT_RESULTS}")
    critical = body.result == REPORT_RESULTS[-1]
    if critical and not (body.told or "").strip():
        raise HTTPException(422, "A critical result must be phoned through. Say who you told.")
    a.payload = {**a.payload, "report": {"findings": body.findings, "impression": body.impression,
                 "signed_by": body.signed_by, "signed_at": datetime.now(timezone.utc).isoformat(),
                 "template": body.template, "comparison": body.comparison, "contrast": body.contrast,
                 "result": body.result, "told": body.told}}
    # The report reaches whoever ordered it. Urgent and critical results also go to their team and become a task.
    study, pid = a.payload.get("study") or "Imaging", a.patient_id
    urgent = body.result in REPORT_RESULTS[2:]
    stay.notify_person(db, username=None, display=a.decided_by, subject=f"Report ready: {study} ({body.result.lower()})",
                       body=f"Impression: {body.impression}", patient_id=pid, priority="urgent" if urgent else "normal")
    if urgent:
        stay.notify_team(db, dept=stay._role_dept(a.required_role), subject=f"{body.result}: {study}",
                         body=f"Impression: {body.impression}" + (f" Told: {body.told}." if body.told else ""),
                         patient_id=pid, priority="urgent")
        stay.new_task(db, title=f"Act on {body.result.split(',')[0].lower()} result: {study}", role=a.required_role,
                      encounter_id=a.encounter_id, priority="urgent", details=f"Impression: {body.impression}",
                      requested_by=body.signed_by, requested_by_user=me().username, because="imaging result")
    audit.record(db, actor=body.signed_by, actor_type="human", role=body.role, action="report.signed",
                 entity="approval", entity_id=a.id, tier=Tier.T3.value, details={"result": body.result, "told": body.told})
    db.commit()
    return a


REPORT_RESULTS = ["Normal", "Abnormal, routine", "Abnormal, urgent", "Critical, phoned through"]


@router.get("/audit", response_model=list[AuditOut], dependencies=[Depends(require_admin)])
def list_audit(limit: int = Query(100, le=500), db: Session = Depends(get_db)):
    """The full, append-only audit log. Administrators only; everyone else has their Log."""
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


# ---------------------------------------------------------------- shift handover
@router.get("/handover/form")
def handover_form():
    return {"fields": stay.fields(stay.HANDOVER_SPEC)}


class HandoverIn(BaseModel):
    sbar: dict[str, str] = Field(default_factory=dict)  # S, B, A, R as the nurse edited them
    answers: dict[str, Any] = Field(default_factory=dict)
    handed_to: str | None = Field(None, max_length=64)  # the username of the nurse taking over


@router.post("/encounters/{encounter_id}/handover")
def give_handover(encounter_id: int, body: HandoverIn, db: Session = Depends(get_db)):
    """The nurse's handover, as they edited it and with their own picks, signed into the case folder and sent to the
    nurse taking over."""
    from app.models import ClinicalNote, User

    enc, p = stay.patient_of(db, encounter_id)
    if enc is None:
        raise HTTPException(404, "Encounter not found")
    who, role = actor()
    labels = {f["name"]: f["label"] for f in stay.fields(stay.HANDOVER_SPEC)}
    lines = [f"{k}: {body.sbar[k].strip()}" for k in ("Situation", "Background", "Assessment", "Recommendation") if body.sbar.get(k, "").strip()]
    for k, v in body.answers.items():
        if k in labels and v not in (None, "", []):
            lines.append(f"{labels[k]}: {', '.join(v) if isinstance(v, list) else v}")
    if not lines:
        raise HTTPException(422, "The handover is empty")
    target = db.scalar(select(User).where(User.username == body.handed_to)) if body.handed_to else None
    if body.handed_to and target is None:
        raise HTTPException(404, "No such staff member")
    title = f"Handover: {p.full_name}" + (f" to {target.display_name}" if target else "")
    n = ClinicalNote(encounter_id=enc.id, department="ward", kind="handover", title=title, body="\n".join(lines),
                     drafted_by_agent=None, requested_by=who, status="signed", signed_by=who, signed_at=datetime.now(timezone.utc))
    db.add(n)
    db.flush()
    if target:
        stay.notify_person(db, username=target.username, display=None, subject=f"Handover from {who}: {p.full_name}",
                           body="\n".join(lines), patient_id=p.id)
    audit.record(db, actor=who, actor_type="human", role=role, action="handover.given", entity="encounter", entity_id=enc.id,
                 tier=Tier.T1.value, details={"to": target.display_name if target else None})
    db.commit()
    return _note_out(n)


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
