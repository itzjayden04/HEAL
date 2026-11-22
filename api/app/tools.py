"""Agent tools. Import this module once so the tools register themselves."""

from sqlalchemy import select

from app.autonomy import tool
from app.dosing import compute_dose
from app.llm import get_llm
from app.models import Bed, Encounter, FormularyDrug, Patient, Task, Tier


# ---------- T0: read ----------
@tool("beds.free", Tier.T0)
def free_beds(ctx, ward: str | None = None) -> list[dict]:
    stmt = select(Bed).where(Bed.status == "free")
    if ward:
        stmt = stmt.where(Bed.ward == ward)
    return [{"id": b.id, "label": b.label, "ward": b.ward, "bed_type": b.bed_type} for b in ctx.select(stmt)]


# ---------- T1: paperwork ----------
@tool("tasks.create", Tier.T1)
def create_task(ctx, title: str, department: str, encounter_id: int | None = None,
                assigned_role: str | None = None, depends_on: list[int] | None = None) -> dict:
    task = Task(title=title, department=department, encounter_id=encounter_id, assigned_role=assigned_role,
                assigned_agent=ctx.agent.name, depends_on=depends_on or [], tier=Tier.T1.value)
    ctx.db.add(task)
    ctx.db.flush()
    return {"task_id": task.id}


# ---------- T2: suggest, a human confirms ----------
@tool("pharmacy.suggest_dose", Tier.T2, approver_role="ed_physician")
def suggest_dose(ctx, patient_id: int, drug_name: str, encounter_id: int | None = None) -> dict:
    patient = ctx.get(Patient, patient_id)
    if patient is None:
        raise ValueError(f"No patient {patient_id}.")
    drug = ctx.select(select(FormularyDrug).where(FormularyDrug.name == drug_name))
    if not drug:
        raise ValueError(f"'{drug_name}' is not in the formulary.")
    result = compute_dose(drug[0], patient)

    # The LLM only explains the deterministic result. It never sees a chance to change it.
    rationale = get_llm().complete(
        system="You are a clinical pharmacist assistant. Explain the dose calculation below in 2-3 plain "
        "sentences for a doctor. Do not change or suggest any numbers.",
        user="\n".join([*result.steps, *result.warnings]),
    )
    approval = ctx.propose(
        action="medication_order",
        payload=result.as_dict(),
        rationale=rationale,
        patient_id=patient_id,
        encounter_id=encounter_id,
    )
    return {"approval_id": approval.id, **result.as_dict()}


@tool("imaging.suggest_order", Tier.T2, approver_role="ed_physician")
def suggest_imaging(ctx, encounter_id: int, study: str, reason: str) -> dict:
    enc = ctx.get(Encounter, encounter_id)
    if enc is None:
        raise ValueError(f"No encounter {encounter_id}.")
    approval = ctx.propose(
        action="imaging_order",
        payload={"study": study, "reason": reason},
        rationale=reason,
        patient_id=enc.patient_id,
        encounter_id=encounter_id,
    )
    return {"approval_id": approval.id}
