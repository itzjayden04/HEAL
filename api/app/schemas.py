from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PatientOut(ORM):
    id: int
    mrn: str
    full_name: str
    date_of_birth: date
    sex: str
    weight_kg: float | None
    egfr: float | None
    allergies: list[str]
    pgx: list[dict] | None = None


class BedOut(ORM):
    id: int
    ward: str
    label: str
    bed_type: str
    status: str
    patient_id: int | None


class EncounterOut(ORM):
    id: int
    patient_id: int
    encounter_type: str
    department: str
    status: str
    chief_complaint: str | None
    triage_level: int | None
    vitals: dict[str, Any] = {}
    bed_id: int | None
    arrived_at: datetime


class TaskOut(ORM):
    id: int
    encounter_id: int | None
    title: str
    department: str
    assigned_role: str | None
    assigned_agent: str | None
    status: str
    tier: str
    depends_on: list[int]
    payload: dict = {}
    created_at: datetime | None = None
    updated_at: datetime | None = None


class ApprovalOut(ORM):
    id: int
    patient_id: int | None
    encounter_id: int | None
    requested_by_agent: str
    tool: str
    action: str
    payload: dict[str, Any]
    rationale: str | None
    required_role: str
    status: str
    decided_by: str | None
    decided_at: datetime | None
    decision_note: str | None
    created_at: datetime


class DecisionIn(BaseModel):
    decided_by: str | None = None
    role: str | None = None
    note: str | None = None


class AuditOut(ORM):
    id: int
    ts: datetime
    actor: str
    actor_type: str
    role: str | None
    action: str
    entity: str | None
    entity_id: int | None
    tier: str | None
    details: dict[str, Any]


class AgentOut(ORM):
    name: str
    display_name: str
    department: str
    description: str
    max_tier: str
    tools: list[str]
    enabled: bool


class ToolOut(ORM):
    name: str
    display_name: str
    department: str
    description: str
    tier: str
    approver_role: str | None


class ManifestSummary(ORM):
    role: str
    display_name: str
    department: str
    color: str


class ManifestOut(ManifestSummary):
    manifest: dict[str, Any]


class DrugOut(ORM):
    id: int
    name: str
    drug_class: str
    route: str
    frequency: str
    unit: str
    dose_per_kg: float | None
    fixed_dose: float | None
    max_single_dose: float
    max_daily_dose: float | None
    renal_egfr_threshold: float | None
    renal_factor: float | None
    allergy_group: str | None


class RegisterIn(BaseModel):
    full_name: str
    date_of_birth: date
    sex: str
    weight_kg: float | None = None
    allergies: list[str] = []
    phone: str | None = None
    chief_complaint: str
    registered_by: str | None = None


class VitalsIn(BaseModel):
    vitals: dict[str, float | int | None]
    recorded_by: str | None = None


class TaskPatch(BaseModel):
    status: str
    changed_by: str | None = None
    role: str | None = None


class ReportIn(BaseModel):
    findings: str
    impression: str
    signed_by: str | None = None
    role: str | None = None


class AgentPatch(BaseModel):
    enabled: bool
    changed_by: str | None = None


class RunToolIn(BaseModel):
    args: dict[str, Any] = {}
