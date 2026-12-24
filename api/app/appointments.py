"""Clinic appointments: who sees whom, when, and what came of it.

The front desk books and the doctor accepts. A doctor who books for their own clinic has already accepted. HEAL refuses
two things at once: a doctor, a patient or a room can be in one place at a time.
"""

from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.hospital import DOCTOR_ROLES
from app.models import Appointment, Patient, User

ROLES = {*DOCTOR_ROLES, "reception", "admin"}
ROOMS = ["Room 1", "Room 2", "Room 3", "Room 4", "Telephone", "Video"]
LIVE = ("requested", "booked", "arrived")
# What each step may follow, and who takes it: the doctor it is with, or the front desk as well.
STEPS = {
    "booked": ({"requested"}, "doctor"),
    "declined": ({"requested"}, "doctor"),
    "arrived": ({"booked"}, "any"),
    "done": ({"arrived", "booked"}, "doctor"),
    "missed": ({"booked"}, "any"),
    "cancelled": ({"requested", "booked"}, "any"),
}


def out(a: Appointment) -> dict:
    return {k: getattr(a, k) for k in ("id", "patient_id", "doctor_id", "reason", "starts_at", "minutes", "room", "status",
                                       "note", "created_by", "encounter_id")}


def clash(db: Session, *, doctor_id: int, patient_id: int, room: str | None, starts_at: datetime, minutes: int, skip: int | None = None) -> str | None:
    ends = starts_at + timedelta(minutes=minutes)
    near = db.scalars(select(Appointment).where(Appointment.status.in_(LIVE), Appointment.starts_at < ends,
                                                 Appointment.starts_at > starts_at - timedelta(hours=8), Appointment.id != (skip or 0)))
    for a in near:
        if a.starts_at + timedelta(minutes=a.minutes) <= starts_at:
            continue
        if a.doctor_id == doctor_id:
            return "The doctor already has an appointment then"
        if a.patient_id == patient_id:
            return "The patient already has an appointment then"
        if room and room.startswith("Room") and a.room == room:
            return f"{room} is taken then"
    return None


# mrn, doctor, reason, days from this Monday, time, minutes, room, status
SAMPLE = [
    ("HEAL-1017", "clinic_doctor", "Asthma review", -6, (9, 0), 30, "Room 1", "done"),
    ("HEAL-1018", "clinic_doctor", "Kidney function review", -6, (10, 0), 30, "Room 1", "done"),
    ("HEAL-1019", "clinic_doctor", "Blood pressure check", -3, (9, 30), 15, "Room 2", "missed"),
    ("HEAL-1020", "clinic_doctor", "Migraine follow-up", -4, (11, 0), 30, "Room 1", "done"),
    ("HEAL-1017", "orthopaedic", "Knee pain, first visit", -4, (14, 0), 45, "Room 3", "done"),
    ("HEAL-1018", "clinic_doctor", "Diabetes review", 0, (9, 0), 30, "Room 1", "done"),
    ("HEAL-1019", "clinic_doctor", "Blood pressure check", 0, (10, 0), 15, "Room 1", "done"),
    ("HEAL-1020", "clinic_doctor", "Migraine follow-up", 1, (9, 0), 30, "Room 2", "done"),
    ("HEAL-1017", "clinic_doctor", "Asthma inhaler check", 1, (11, 0), 15, "Telephone", "cancelled"),
    ("HEAL-1018", "physician", "Blood results", 2, (10, 0), 30, "Room 4", "done"),
    ("HEAL-1019", "orthopaedic", "Shoulder pain", 3, (14, 30), 30, "Room 3", "missed"),
    ("HEAL-1020", "clinic_doctor", "Blood test results", 4, (9, 0), 15, "Video", "booked"),
    ("HEAL-1017", "clinic_doctor", "Asthma review", 4, (10, 0), 30, "Room 1", "booked"),
    ("HEAL-1018", "clinic_doctor", "Kidney function review", 4, (11, 30), 30, "Room 1", "booked"),
    ("HEAL-1019", "clinic_doctor", "Blood pressure check", 4, (14, 0), 15, "Room 2", "requested"),
    ("HEAL-1010", "clinic_doctor", "After hospital: chest infection", 7, (9, 0), 30, "Room 1", "booked"),
    ("HEAL-1011", "clinic_doctor", "After hospital: leg wound check", 7, (10, 30), 30, "Room 2", "requested"),
    ("HEAL-1012", "clinic_doctor", "After hospital: heart failure review", 8, (9, 0), 45, "Room 1", "requested"),
    ("HEAL-1017", "orthopaedic", "Knee pain, second visit", 8, (14, 0), 30, "Room 3", "booked"),
    ("HEAL-1020", "clinic_doctor", "Migraine follow-up", 11, (10, 0), 30, "Room 1", "booked"),
    ("HEAL-1018", "physician", "Diabetes plan", 9, (11, 0), 30, "Room 4", "requested"),
    ("HEAL-1013", "paediatrician", "After hospital: kidney infection", 10, (9, 30), 30, "Room 2", "booked"),
    ("HEAL-1019", "clinic_doctor", "Blood pressure check", 10, (11, 0), 15, "Telephone", "booked"),
]


def ensure_demo(db: Session, today: date | None = None) -> int:
    """Sample appointments for the sample patients, once. Nothing is touched after the first start."""
    if db.scalar(select(func.count()).select_from(Appointment)):
        return 0
    people = {p.mrn: p.id for p in db.scalars(select(Patient))}
    doctors = {u.username: u for u in db.scalars(select(User).where(User.active))}
    d = today or date.today()
    base = d - timedelta(days=d.weekday())
    here = timezone(timedelta(hours=8))  # the sample hospital is in Malaysia
    now, n = datetime.now(timezone.utc), 0
    for mrn, who, reason, days, (hh, mm), minutes, room, status in SAMPLE:
        if mrn not in people or who not in doctors:
            continue
        at = datetime(base.year, base.month, base.day, hh, mm, tzinfo=here) + timedelta(days=days)
        # The week moves under the sample: nothing ahead of us is finished, and nothing behind us is still a request.
        if at > now and status in ("done", "missed"):
            status = "booked"
        elif at < now and status in ("requested", "booked"):
            status = "done"
        db.add(Appointment(patient_id=people[mrn], doctor_id=doctors[who].id, reason=reason, starts_at=at, minutes=minutes, room=room,
                           status=status, created_by="Reception"))
        n += 1
    db.commit()
    return n
