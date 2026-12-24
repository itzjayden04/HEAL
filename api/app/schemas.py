from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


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
    phone: str | None = None
    profile: dict[str, Any] | None = None
    # "recorded" / "none_confirmed" / "not_confirmed" (app/dosing.py). Null when this work type may not see allergies.
    allergy_status: str | None = None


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
    stay: dict[str, Any] | None = None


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
    # GET /approvals only: a medicine order not yet given, checked again now (dosing.safety_now). Never stored.
    safety: dict[str, Any] | None = None


class DecisionIn(BaseModel):
    decided_by: str | None = None
    role: str | None = None
    note: str | None = None
    # What the person changed before approving: the suggestion is a starting point, not the only option.
    # triage_level: {"level": 1-5}; bed_assignment: {"bed_id": any free or being-cleaned bed}.
    changes: dict[str, Any] | None = None


class VerifyIn(DecisionIn):
    """What the pharmacist chose on verifying: where it is supplied from, for how long, and any intervention."""
    supply_from: str = "Main pharmacy"
    days: int | None = Field(None, ge=1, le=90)
    interventions: list[str] = []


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
    gene_rules: list[str] = []  # genes with a rule for this medicine (app/pgx.py)
    # GET /formulary?patient_id= only: this medicine checked against that patient (dosing.checks_for), so a screen
    # never keeps its own copy of the allergy or gene rules. null without patient_id, and for a work type that
    # may not see clinical data. {"patient_id", "checks": [{key, state, note}] x3, "state", "note"}.
    for_patient: dict[str, Any] | None = None


class RegisterIn(BaseModel):
    full_name: str
    date_of_birth: date
    sex: str
    weight_kg: float | None = None
    allergies: list[str] = []
    allergies_confirmed: bool = False  # someone asked, and the patient has no known allergies
    phone: str | None = None
    chief_complaint: str
    registered_by: str | None = None
    # Staff choose the kind of visit and where the patient goes; the old default (ED, waiting) is only the default.
    visit_type: str = "ED"
    department: str = "ed"
    profile: dict[str, Any] | None = None


class VitalsIn(BaseModel):
    vitals: dict[str, float | int | None]
    recorded_by: str | None = None


class TaskStep(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    done: bool = False


class TaskPatch(BaseModel):
    """Any subset: a status move, the shared to-do details, or this person's own star and My Day."""

    status: str | None = None
    changed_by: str | None = None
    role: str | None = None
    title: str | None = Field(None, min_length=1, max_length=200)
    priority: str | None = None
    due_at: datetime | None = None
    clear_due: bool = False
    note: str | None = Field(None, max_length=4000)
    steps: list[TaskStep] | None = Field(None, max_length=30)
    starred: bool | None = None
    my_day: date | None = None  # the person's own today; null with clear_my_day removes it
    clear_my_day: bool = False


class TaskIn(BaseModel):
    """A task a person adds by hand (quick add). It goes to their own team unless they pick another."""

    title: str = Field(min_length=1, max_length=200)
    assigned_role: str | None = None
    encounter_id: int | None = None
    priority: str = "routine"
    due_at: datetime | None = None
    note: str | None = Field(None, max_length=4000)
    my_day: date | None = None
    starred: bool = False


class ReportIn(BaseModel):
    findings: str
    impression: str
    signed_by: str | None = None
    role: str | None = None
    # The radiologist's own choices, as on any reporting system: what was compared, contrast, and how urgent the result is.
    template: str | None = Field(None, max_length=80)
    comparison: str | None = Field(None, max_length=120)
    contrast: str | None = Field(None, max_length=40)
    result: str = "Normal"
    told: str | None = Field(None, max_length=120)


class AgentPatch(BaseModel):
    enabled: bool
    changed_by: str | None = None


class RunToolIn(BaseModel):
    args: dict[str, Any] = {}
