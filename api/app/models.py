"""Database schema for HEAL.

Clinical records (patients, encounters, beds, tasks) are only ever changed by
humans or by T1 paperwork tools. T2 agent tools can only write to `approvals`
(see app/autonomy.py).
"""

from datetime import date, datetime
from enum import Enum

from sqlalchemy import (
    ARRAY,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class Tier(str, Enum):
    T0 = "T0"  # read only
    T1 = "T1"  # draft / execute paperwork, logged
    T2 = "T2"  # suggest only; a human must confirm
    T3 = "T3"  # out of scope (never automated)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Patient(TimestampMixin, Base):
    __tablename__ = "patients"

    id: Mapped[int] = mapped_column(primary_key=True)
    mrn: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    date_of_birth: Mapped[date] = mapped_column(Date)
    sex: Mapped[str] = mapped_column(String(1))  # M / F / X
    weight_kg: Mapped[float | None] = mapped_column(Float)
    egfr: Mapped[float | None] = mapped_column(Float)  # mL/min/1.73m2, drives renal dose adjustment
    allergies: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    # Gene results read from lab reports (app/pgx.py): [{"gene", "result", "diplotype"?, "source", "recorded_by", "recorded_at"}]
    pgx: Mapped[list] = mapped_column(JSONB, default=list)
    phone: Mapped[str | None] = mapped_column(String(32))
    notes: Mapped[str | None] = mapped_column(Text)
    # Front-desk details staff choose and keep up to date (app/stay.py PROFILE_SPEC): IC, next of kin, payer, language.
    profile: Mapped[dict] = mapped_column(JSONB, default=dict)

    encounters: Mapped[list["Encounter"]] = relationship(back_populates="patient")


class Bed(TimestampMixin, Base):
    __tablename__ = "beds"

    id: Mapped[int] = mapped_column(primary_key=True)
    ward: Mapped[str] = mapped_column(String(64), index=True)
    label: Mapped[str] = mapped_column(String(32), unique=True)
    bed_type: Mapped[str] = mapped_column(String(32), default="general")  # general / resus / isolation / icu
    status: Mapped[str] = mapped_column(String(16), default="free")  # free / occupied / cleaning / blocked
    patient_id: Mapped[int | None] = mapped_column(ForeignKey("patients.id"))


class Encounter(TimestampMixin, Base):
    __tablename__ = "encounters"

    id: Mapped[int] = mapped_column(primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    encounter_type: Mapped[str] = mapped_column(String(16))  # ED / inpatient / outpatient
    department: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(24), default="waiting")
    # waiting / triaged / in_treatment / admitted / discharging / discharged
    chief_complaint: Mapped[str | None] = mapped_column(Text)
    triage_level: Mapped[int | None] = mapped_column(Integer)  # 1 (resus) .. 5 (non-urgent)
    vitals: Mapped[dict] = mapped_column(JSONB, default=dict)  # latest set: hr, sbp, dbp, rr, spo2, temp, pain, gcs
    bed_id: Mapped[int | None] = mapped_column(ForeignKey("beds.id"))
    arrived_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    discharged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # This visit's stay and services, as staff chose them (app/stay.py STAY_SPEC): room class, diet, meals, special
    # care, extras, and a bed held for later (reserved_bed_id).
    stay: Mapped[dict] = mapped_column(JSONB, default=dict)

    patient: Mapped[Patient] = relationship(back_populates="encounters")


class Task(TimestampMixin, Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int | None] = mapped_column(ForeignKey("encounters.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    department: Mapped[str] = mapped_column(String(32))
    assigned_role: Mapped[str | None] = mapped_column(String(32))
    assigned_agent: Mapped[str | None] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending / blocked / in_progress / done
    tier: Mapped[str] = mapped_column(String(2), default=Tier.T1.value)
    # Ids of tasks that must be done before this one can start (Liaison uses this).
    depends_on: Mapped[list[int]] = mapped_column(ARRAY(Integer), default=list)
    payload: Mapped[dict] = mapped_column(JSONB, default=dict)


class Approval(TimestampMixin, Base):
    """A T2 suggestion waiting for a human. The only table T2 tools may write."""

    __tablename__ = "approvals"

    id: Mapped[int] = mapped_column(primary_key=True)
    patient_id: Mapped[int | None] = mapped_column(ForeignKey("patients.id"), index=True)
    encounter_id: Mapped[int | None] = mapped_column(ForeignKey("encounters.id"))
    requested_by_agent: Mapped[str] = mapped_column(String(64))
    tool: Mapped[str] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(64))  # e.g. medication_order, imaging_order
    payload: Mapped[dict] = mapped_column(JSONB, default=dict)
    rationale: Mapped[str | None] = mapped_column(Text)
    required_role: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)  # pending / approved / rejected
    decided_by: Mapped[str | None] = mapped_column(String(120))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_note: Mapped[str | None] = mapped_column(Text)


class AuditLog(Base):
    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(primary_key=True)
    ts: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)
    actor: Mapped[str] = mapped_column(String(120))  # agent name or human name
    actor_type: Mapped[str] = mapped_column(String(8))  # human / agent / system
    role: Mapped[str | None] = mapped_column(String(32))
    action: Mapped[str] = mapped_column(String(64))
    entity: Mapped[str | None] = mapped_column(String(32))
    entity_id: Mapped[int | None] = mapped_column(Integer)
    tier: Mapped[str | None] = mapped_column(String(2))
    details: Mapped[dict] = mapped_column(JSONB, default=dict)


class Agent(TimestampMixin, Base):
    __tablename__ = "agents"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True)
    display_name: Mapped[str] = mapped_column(String(120))
    department: Mapped[str] = mapped_column(String(32))
    description: Mapped[str] = mapped_column(Text)
    max_tier: Mapped[str] = mapped_column(String(2))
    tools: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    enabled: Mapped[bool] = mapped_column(default=True)


class Tool(TimestampMixin, Base):
    __tablename__ = "tools"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True)
    display_name: Mapped[str] = mapped_column(String(120))
    department: Mapped[str] = mapped_column(String(32))
    description: Mapped[str] = mapped_column(Text)
    tier: Mapped[str] = mapped_column(String(2))
    # For T2 tools: the role that must sign off on the approval.
    approver_role: Mapped[str | None] = mapped_column(String(32))


class RoleManifest(TimestampMixin, Base):
    __tablename__ = "role_manifests"

    id: Mapped[int] = mapped_column(primary_key=True)
    role: Mapped[str] = mapped_column(String(32), unique=True)
    display_name: Mapped[str] = mapped_column(String(120))
    department: Mapped[str] = mapped_column(String(32))
    color: Mapped[str] = mapped_column(String(16), default="teal")
    # Full manifest: nav, panels, tools, agents, max_tier. Kept as JSON so new
    # departments are config-only.
    manifest: Mapped[dict] = mapped_column(JSONB, default=dict)


class FormularyDrug(TimestampMixin, Base):
    """Deterministic dosing rules. The LLM never picks a number; it only explains it."""

    __tablename__ = "formulary"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    drug_class: Mapped[str] = mapped_column(String(80))
    route: Mapped[str] = mapped_column(String(16))
    frequency: Mapped[str] = mapped_column(String(32))
    unit: Mapped[str] = mapped_column(String(8), default="mg")
    # Either weight-based (dose_per_kg) or fixed (fixed_dose). Fixed wins if both set.
    dose_per_kg: Mapped[float | None] = mapped_column(Float)
    fixed_dose: Mapped[float | None] = mapped_column(Float)
    max_single_dose: Mapped[float] = mapped_column(Float)
    max_daily_dose: Mapped[float | None] = mapped_column(Float)
    # Renal adjustment: if eGFR < renal_egfr_threshold, multiply by renal_factor.
    # renal_factor == 0 means contraindicated below the threshold.
    renal_egfr_threshold: Mapped[float | None] = mapped_column(Float)
    renal_factor: Mapped[float | None] = mapped_column(Float)
    round_to: Mapped[float] = mapped_column(Float, default=1.0)
    allergy_group: Mapped[str | None] = mapped_column(String(40))  # e.g. penicillin, nsaid, sulfa
    notes: Mapped[str | None] = mapped_column(Text)


class LiaisonThread(TimestampMixin, Base):
    """One chat conversation with Liaison. Keeps the context between messages: which case folder is in
    focus, and a question Liaison is waiting on (asking instead of guessing)."""

    __tablename__ = "liaison_threads"

    id: Mapped[str] = mapped_column(String(16), primary_key=True)  # LT-XXXXXX
    role: Mapped[str] = mapped_column(String(32))
    user_name: Mapped[str] = mapped_column(String(120))
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), index=True)  # whose chat this is
    focus_encounter_id: Mapped[int | None] = mapped_column(ForeignKey("encounters.id"))
    pending: Mapped[dict | None] = mapped_column(JSONB)  # {intent, fields, missing, question}


class LiaisonMessage(TimestampMixin, Base):
    __tablename__ = "liaison_messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    thread_id: Mapped[str] = mapped_column(ForeignKey("liaison_threads.id"), index=True)
    author: Mapped[str] = mapped_column(String(16))  # user / liaison
    text: Mapped[str] = mapped_column(Text)
    data: Mapped[dict] = mapped_column(JSONB, default=dict)  # routing decision and the requests it made


class LiaisonRequest(TimestampMixin, Base):
    """One intent split out of a chat message: a leaf in the patient's case folder."""

    __tablename__ = "liaison_requests"

    id: Mapped[str] = mapped_column(String(20), primary_key=True)  # LX-YY-000001
    thread_id: Mapped[str] = mapped_column(ForeignKey("liaison_threads.id"), index=True)
    message_id: Mapped[int | None] = mapped_column(ForeignKey("liaison_messages.id"))
    seq: Mapped[int] = mapped_column(Integer, default=1)
    intent: Mapped[str] = mapped_column(String(32))
    text: Mapped[str] = mapped_column(Text)
    department: Mapped[str] = mapped_column(String(32))
    agent: Mapped[str | None] = mapped_column(String(64))
    tool: Mapped[str | None] = mapped_column(String(64))
    tier: Mapped[str] = mapped_column(String(2))
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    verify_flag: Mapped[bool] = mapped_column(default=False)
    status: Mapped[str] = mapped_column(String(16))  # done / suggested / waiting / needs_input / refused / failed
    summary: Mapped[str] = mapped_column(Text, default="")
    patient_id: Mapped[int | None] = mapped_column(ForeignKey("patients.id"), index=True)
    encounter_id: Mapped[int | None] = mapped_column(ForeignKey("encounters.id"), index=True)
    result: Mapped[dict] = mapped_column(JSONB, default=dict)


class User(TimestampMixin, Base):
    """A staff account. Sign-in checks a PBKDF2 hash. An encrypted copy lets an administrator read the current
    password (the hospital's choice); staff cannot change their own password."""

    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(120))
    title: Mapped[str | None] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(32))  # primary work type
    # Every work type this person may sign in as (a doctor can cover ED and a ward). Always includes `role`.
    work_types: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    password_hash: Mapped[str] = mapped_column(String(256))
    password_enc: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(default=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The person's own name and look for their agent. Empty means the default ("<Role> Agent", Sprout the mascot).
    agent_name: Mapped[str | None] = mapped_column(String(40))
    agent_avatar: Mapped[str | None] = mapped_column(String(32))


class Shift(TimestampMixin, Base):
    """One person on one day or night shift (app/rota.py). A person works at most one shift a day."""

    __tablename__ = "shifts"
    __table_args__ = (UniqueConstraint("user_id", "day"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    day: Mapped[date] = mapped_column(Date, index=True)
    kind: Mapped[str] = mapped_column(String(8))  # day / night
    created_by: Mapped[str] = mapped_column(String(120))


class ShiftNeed(TimestampMixin, Base):
    """How many people a team needs on a shift. Without a row, app/rota.py NEEDS applies."""

    __tablename__ = "shift_needs"
    __table_args__ = (UniqueConstraint("team", "kind"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    team: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(8))
    need: Mapped[int] = mapped_column(Integer)


class Appointment(TimestampMixin, Base):
    """A clinic appointment (app/appointments.py). People book, accept and close it; no agent writes here."""

    __tablename__ = "appointments"

    id: Mapped[int] = mapped_column(primary_key=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    reason: Mapped[str] = mapped_column(String(200))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    minutes: Mapped[int] = mapped_column(Integer, default=30)
    room: Mapped[str | None] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(16), default="requested")
    # requested / booked / arrived / done / missed / declined / cancelled
    note: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(String(120))
    encounter_id: Mapped[int | None] = mapped_column(ForeignKey("encounters.id"))  # the clinic visit it opened


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    role: Mapped[str | None] = mapped_column(String(32))  # the work type chosen at sign-in
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ClinicalNote(TimestampMixin, Base):
    """A document an agent drafted: a note in a visit's folder, or team paperwork with no patient
    (incident report, work order, cycle record). Agents draft (T1); a human signs. Signed means final."""

    __tablename__ = "clinical_notes"

    id: Mapped[int] = mapped_column(primary_key=True)
    encounter_id: Mapped[int | None] = mapped_column(ForeignKey("encounters.id"), index=True)
    department: Mapped[str | None] = mapped_column(String(32), index=True)
    kind: Mapped[str] = mapped_column(String(48))  # the tool that drafted it, e.g. ward_round / incident_report
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    drafted_by_agent: Mapped[str | None] = mapped_column(String(64))
    requested_by: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(16), default="draft")  # draft / signed
    signed_by: Mapped[str | None] = mapped_column(String(120))
    signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Message(TimestampMixin, Base):
    """Staff messaging, like email but only inside the hospital. A message sits in one channel:
    general (a broadcast to everyone), department (everyone working in that department), personnel (one
    person) or group (the members of a message group). Replies point at the first message of the thread."""

    __tablename__ = "messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    channel: Mapped[str] = mapped_column(String(16), index=True)  # general / department / personnel / group
    target: Mapped[str | None] = mapped_column(String(64), index=True)  # department key, username or group id
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("messages.id"), index=True)
    sender_username: Mapped[str | None] = mapped_column(String(64), index=True)  # None for HEAL itself
    sender_name: Mapped[str] = mapped_column(String(120))
    sender_role: Mapped[str | None] = mapped_column(String(32))
    subject: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="")
    priority: Mapped[str] = mapped_column(String(10), default="normal")  # critical / urgent / normal / low
    patient_id: Mapped[int | None] = mapped_column(ForeignKey("patients.id"))
    # Something in HEAL this message points at: {"kind": "order" | "task" | "bed", "id": 12}. Only the pointer is kept, so
    # the card in the chat always shows today's status, and only to people who may open that thing.
    card: Mapped[dict | None] = mapped_column(JSONB)
    # The newest reply in the thread (or the message itself). A reply makes the thread unread again.
    last_activity_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)


class MessageGroup(TimestampMixin, Base):
    __tablename__ = "message_groups"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str | None] = mapped_column(String(200))
    icon: Mapped[str] = mapped_column(String(32), default="groups")
    members: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)  # usernames
    created_by: Mapped[str | None] = mapped_column(String(64))


class MessageState(Base):
    """One person's view of one thread: read, starred, archived."""

    __tablename__ = "message_states"

    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id"), primary_key=True)
    username: Mapped[str] = mapped_column(String(64), primary_key=True)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    starred: Mapped[bool] = mapped_column(default=False)
    archived: Mapped[bool] = mapped_column(default=False)
