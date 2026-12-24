"""The shift planner (administrators) and clinic appointments (front desk and doctors)."""

from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import appointments, audit, rota
from app.auth import actor, current_user, require_admin
from app.db import get_db
from app.hospital import DOCTOR_ROLES
from app.models import Appointment, Encounter, Patient, Shift, ShiftNeed, User

router = APIRouter(tags=["planning"])


# ---------------------------------------------------------------- shifts
class ShiftIn(BaseModel):
    user_id: int
    day: date
    kind: str = Field(pattern="^(day|night)$")
    over: bool = False  # yes, past the weekly hours


class NeedIn(BaseModel):
    team: str
    kind: str = Field(pattern="^(day|night)$")
    need: int = Field(ge=0, le=99)


class WeekIn(BaseModel):
    start: date


@router.get("/rota")
def read_rota(start: date, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    return rota.week(db, start)


@router.post("/rota/shifts", status_code=201)
def add_shift(body: ShiftIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.get(User, body.user_id)
    if u is None or not u.active or u.role not in rota.GROUP_OF:
        raise HTTPException(404, "No such staff member")
    near = db.scalars(select(Shift).where(Shift.user_id == u.id, Shift.day >= body.day - timedelta(days=8), Shift.day <= body.day + timedelta(days=8)))
    why, may = rota.problem({s.day: s.kind for s in near}, body.day, body.kind)
    if why and not (may and body.over):
        raise HTTPException(409, f"{u.display_name}: {why[0].lower()}{why[1:]}")
    s = Shift(user_id=u.id, day=body.day, kind=body.kind, created_by=admin.display_name)
    db.add(s)
    audit.record(db, actor=admin.display_name, actor_type="human", role="admin", action="shift.added", entity="user", entity_id=u.id,
                 details={"day": body.day.isoformat(), "kind": body.kind, "name": u.display_name, **({"over_hours": True} if why else {})})
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, f"{u.display_name} already has a shift that day") from None
    return {"id": s.id}


@router.delete("/rota/shifts/{user_id}/{day}", status_code=204)
def remove_shift(user_id: int, day: date, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    s = db.scalar(select(Shift).where(Shift.user_id == user_id, Shift.day == day))
    if s is None:
        raise HTTPException(404, "That shift is already gone")
    u = db.get(User, user_id)
    audit.record(db, actor=admin.display_name, actor_type="human", role="admin", action="shift.removed", entity="user", entity_id=user_id,
                 details={"day": day.isoformat(), "kind": s.kind, "name": u.display_name if u else None})
    db.delete(s)
    db.commit()


@router.put("/rota/needs")
def set_need(body: NeedIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    if body.team not in rota.GROUPS:
        raise HTTPException(422, "Pick a team")
    n = db.scalar(select(ShiftNeed).where(ShiftNeed.team == body.team, ShiftNeed.kind == body.kind))
    if n is None:
        n = ShiftNeed(team=body.team, kind=body.kind, need=body.need)
        db.add(n)
    n.need = body.need
    audit.record(db, actor=admin.display_name, actor_type="human", role="admin", action="shift.need_set", details=body.model_dump())
    db.commit()
    return body


@router.post("/rota/copy-week", status_code=201)
def copy_week(body: WeekIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Start an empty week from the one before it. A shift that would break a rest rule is left open."""
    start = rota.monday(body.start)
    end = start + timedelta(days=7)
    if db.scalar(select(Shift.id).where(Shift.day >= start, Shift.day < end).limit(1)):
        raise HTTPException(409, "This week already has shifts")
    mine = rota._by_person(db.scalars(select(Shift).where(Shift.day >= start - timedelta(days=8), Shift.day <= end)))
    active = {u.id for u in db.scalars(select(User).where(User.active))}
    before = db.scalars(select(Shift).where(Shift.day >= start - timedelta(days=7), Shift.day < start).order_by(Shift.day, Shift.id)).all()
    if not before:
        raise HTTPException(409, "The week before is empty too")
    made = left = 0
    for s in before:
        d = s.day + timedelta(days=7)
        if s.user_id not in active or rota.problem(mine.get(s.user_id, {}), d, s.kind)[0]:
            left += 1
            continue
        mine.setdefault(s.user_id, {})[d] = s.kind
        db.add(Shift(user_id=s.user_id, day=d, kind=s.kind, created_by=admin.display_name))
        made += 1
    audit.record(db, actor=admin.display_name, actor_type="human", role="admin", action="shift.week_copied",
                 details={"start": start.isoformat(), "shifts": made, "left_open": left})
    db.commit()
    return {"made": made, "left": left}


# ---------------------------------------------------------------- appointments
class AppointmentIn(BaseModel):
    patient_id: int
    doctor_id: int
    reason: str = Field(min_length=2, max_length=200)
    starts_at: AwareDatetime
    minutes: int = Field(default=30, ge=5, le=240)
    room: str | None = None


class AppointmentPatch(BaseModel):
    status: str | None = None
    note: str | None = Field(default=None, max_length=300)
    starts_at: AwareDatetime | None = None
    minutes: int | None = Field(default=None, ge=5, le=240)
    room: str | None = None


def _clinic(user: User = Depends(current_user)) -> tuple[User, str]:
    role = actor()[1]
    if role not in appointments.ROLES:
        raise HTTPException(403, "Appointments are for doctors and the front desk")
    return user, role


def _is_doctor(who: tuple[User, str], doctor: User) -> bool:
    """The doctor it is with. An administrator who opened that doctor's workspace covers for them."""
    user, role = who
    return user.id == doctor.id or (user.role == "admin" and role == doctor.role)


def _doctor(db: Session, doctor_id: int) -> User:
    u = db.get(User, doctor_id)
    if u is None or not u.active or u.role not in DOCTOR_ROLES:
        raise HTTPException(422, "Pick a doctor")
    return u


def _ahead(at: datetime) -> None:
    if at < datetime.now(timezone.utc):
        raise HTTPException(422, "That time has passed. Pick a later one.")


@router.get("/appointments")
def list_appointments(start: AwareDatetime, end: AwareDatetime, _: tuple = Depends(_clinic), db: Session = Depends(get_db)):
    if end - start > timedelta(days=100):
        raise HTTPException(422, "Ask for 100 days or less")
    rows = db.scalars(select(Appointment).where(Appointment.starts_at >= start, Appointment.starts_at < end).order_by(Appointment.starts_at, Appointment.id))
    doctors = db.scalars(select(User).where(User.active, User.role.in_(DOCTOR_ROLES)).order_by(User.display_name)).all()
    shifts = db.scalars(select(Shift).where(Shift.day >= start.date() - timedelta(days=1), Shift.day <= end.date() + timedelta(days=1))).all()
    ids = {u.id for u in doctors}
    return {"items": [appointments.out(a) for a in rows], "rooms": appointments.ROOMS,
            "doctors": [{"id": u.id, "name": u.display_name, "role": u.role} for u in doctors],
            # Day shifts of the doctors, so a page can say when somebody is booked on a day they do not work.
            "on_shift": [[s.user_id, s.day] for s in shifts if s.kind == "day" and s.user_id in ids],
            "planned_days": sorted({s.day for s in shifts})}


@router.post("/appointments", status_code=201)
def book(body: AppointmentIn, who: tuple = Depends(_clinic), db: Session = Depends(get_db)):
    doctor = _doctor(db, body.doctor_id)
    if db.get(Patient, body.patient_id) is None:
        raise HTTPException(404, "Patient not found")
    if body.room and body.room not in appointments.ROOMS:
        raise HTTPException(422, "Pick a room from the list")
    _ahead(body.starts_at)
    db.get(User, doctor.id, with_for_update=True)  # two people booking the same doctor wait for each other
    if why := appointments.clash(db, doctor_id=doctor.id, patient_id=body.patient_id, room=body.room, starts_at=body.starts_at, minutes=body.minutes):
        raise HTTPException(409, why)
    name, role = actor()
    a = Appointment(**body.model_dump(exclude={"reason"}), reason=body.reason.strip(), created_by=name,
                    status="booked" if _is_doctor(who, doctor) else "requested")
    db.add(a)
    db.flush()
    audit.record(db, actor=name, actor_type="human", role=role, action="appointment.made", entity="patient", entity_id=a.patient_id,
                 details={"appointment": a.id, "doctor": doctor.display_name, "at": a.starts_at.isoformat(), "status": a.status})
    db.commit()
    return appointments.out(a)


@router.patch("/appointments/{appointment_id}")
def change(appointment_id: int, body: AppointmentPatch, who: tuple = Depends(_clinic), db: Session = Depends(get_db)):
    a = db.get(Appointment, appointment_id, with_for_update=True)
    if a is None:
        raise HTTPException(404, "Appointment not found")
    doctor = db.get(User, a.doctor_id)
    own, desk = _is_doctor(who, doctor), who[1] in ("reception", "admin")
    if not (own or desk):
        raise HTTPException(403, "This appointment is with another doctor")
    name, role = actor()
    now = datetime.now(timezone.utc)
    details: dict = {"appointment": a.id}
    if body.starts_at or body.minutes or body.room:
        if a.status not in ("requested", "booked"):
            raise HTTPException(409, "This appointment can no longer be moved")
        if body.room and body.room not in appointments.ROOMS:
            raise HTTPException(422, "Pick a room from the list")
        at, mins, room = body.starts_at or a.starts_at, body.minutes or a.minutes, body.room or a.room
        _ahead(at)
        db.get(User, doctor.id, with_for_update=True)
        if why := appointments.clash(db, doctor_id=a.doctor_id, patient_id=a.patient_id, room=room, starts_at=at, minutes=mins, skip=a.id):
            raise HTTPException(409, why)
        details |= {"from": a.starts_at.isoformat(), "to": at.isoformat()}
        moved = at != a.starts_at
        a.starts_at, a.minutes, a.room = at, mins, room
        if moved and not own:
            a.status = "requested"  # a new time is a new question for the doctor
    if body.status:
        if body.status not in appointments.STEPS:
            raise HTTPException(422, "No such step")
        after, by = appointments.STEPS[body.status]
        if a.status not in after:
            raise HTTPException(409, f"This appointment is already {a.status}")
        if by == "doctor" and not own:
            raise HTTPException(403, f"{doctor.display_name} decides this")
        if body.status == "missed" and a.starts_at > now:
            raise HTTPException(409, "It has not started yet")
        a.status = body.status
        details["status"] = body.status
        if body.status == "arrived":
            _open_visit(db, a, doctor)
        if body.status == "done" and a.encounter_id and (e := db.get(Encounter, a.encounter_id)) and e.status == "waiting" and not e.bed_id:
            e.status, e.discharged_at = "discharged", now  # the clinic visit it opened ends with it
    if body.note is not None:
        a.note = body.note.strip() or None
    audit.record(db, actor=name, actor_type="human", role=role, action="appointment.changed", entity="patient", entity_id=a.patient_id, details=details)
    db.commit()
    return appointments.out(a)


def _open_visit(db: Session, a: Appointment, doctor: User) -> None:
    """Checking in opens a clinic visit, so the patient is on the hospital's lists. Somebody already here keeps their visit."""
    from app.hospital import ROLE_BY_NAME

    if db.scalar(select(Encounter.id).where(Encounter.patient_id == a.patient_id, Encounter.status != "discharged")):
        return
    e = Encounter(patient_id=a.patient_id, encounter_type="Outpatient", department=ROLE_BY_NAME[doctor.role].dept, status="waiting", chief_complaint=a.reason)
    db.add(e)
    db.flush()
    a.encounter_id = e.id
