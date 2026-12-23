"""Deterministic dosing from the formulary.

Same inputs always give the same dose. Each step is recorded so the UI can
show "how this was calculated" and the LLM can explain it without inventing numbers.
"""

import math
from dataclasses import dataclass, field

from app import pgx
from app.models import FormularyDrug, Patient


class DosingError(ValueError):
    pass


@dataclass
class DoseResult:
    drug: str
    dose: float | None
    unit: str
    route: str
    frequency: str
    contraindicated: bool = False
    warnings: list[str] = field(default_factory=list)
    steps: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "drug": self.drug,
            "dose": self.dose,
            "unit": self.unit,
            "route": self.route,
            "frequency": self.frequency,
            "contraindicated": self.contraindicated,
            "warnings": self.warnings,
            "steps": self.steps,
        }


def _round_down(value: float, step: float) -> float:
    if step <= 0:
        return value
    return round(math.floor(value / step + 1e-9) * step, 4)


def block_reasons(drug: FormularyDrug, patient: Patient) -> list[str]:
    """Why this drug must not go to this patient, on the record as it stands now. Empty when nothing blocks it."""
    try:
        r = compute_dose(drug, patient)
    except DosingError:
        # No dose can be worked out (no weight on record). Allergy and genes were already checked before that point;
        # the kidney stop comes after it, so check it here.
        low = (drug.renal_factor == 0 and drug.renal_egfr_threshold is not None and patient.egfr is not None
               and patient.egfr < drug.renal_egfr_threshold)
        return [f"Contraindicated: eGFR {patient.egfr:g} is below {drug.renal_egfr_threshold:g}."] if low else []
    return r.warnings if r.contraindicated else []


def compute_dose(drug: FormularyDrug, patient: Patient) -> DoseResult:
    res = DoseResult(drug=drug.name, dose=None, unit=drug.unit, route=drug.route, frequency=drug.frequency)

    # 1. Allergy check (hard stop).
    allergies = {a.lower() for a in (patient.allergies or [])}
    if drug.allergy_group and drug.allergy_group.lower() in allergies:
        res.contraindicated = True
        res.warnings.append(f"Allergy: patient is allergic to {drug.allergy_group}.")
        res.steps.append(f"Allergy check: {drug.allergy_group} allergy recorded, so the drug is blocked.")
        return res
    res.steps.append("Allergy check: no matching allergy.")

    # 1b. Gene check (CPIC rules in app/pgx.py): a "block" result stops like an allergy; a "warn" is flagged.
    findings = pgx.check(drug.name, getattr(patient, "pgx", None))
    for f in findings:
        if f.severity == "block":
            res.contraindicated = True
            res.warnings.append(f.message)
            res.steps.append(f"Gene check: {f.result}, so the drug is blocked ({f.rule_id}).")
            return res
        if f.severity == "warn":
            res.warnings.append(f.message)
            res.steps.append(f"Gene check: {f.result}, flagged for the prescriber ({f.rule_id}).")
        else:
            res.steps.append(f"Gene check: no {f.gene} result on record.")
    if not findings:
        res.steps.append("Gene check: no gene rule for this medicine.")

    # 2. Base dose.
    if drug.fixed_dose is not None:
        dose = drug.fixed_dose
        res.steps.append(f"Base dose: fixed {dose:g} {drug.unit}.")
    elif drug.dose_per_kg is not None:
        if not patient.weight_kg:
            raise DosingError(f"{drug.name} is weight-based and the patient has no recorded weight.")
        dose = drug.dose_per_kg * patient.weight_kg
        res.steps.append(
            f"Base dose: {patient.weight_kg:g} kg x {drug.dose_per_kg:g} {drug.unit}/kg = {dose:g} {drug.unit}."
        )
    else:
        raise DosingError(f"{drug.name} has no dosing rule in the formulary.")

    # 3. Renal adjustment.
    if drug.renal_egfr_threshold is not None and drug.renal_factor is not None:
        if patient.egfr is None:
            res.warnings.append("No eGFR on record; renal adjustment not checked.")
            res.steps.append("Renal check: eGFR unknown, flagged for review.")
        elif patient.egfr < drug.renal_egfr_threshold:
            if drug.renal_factor == 0:
                res.contraindicated = True
                res.warnings.append(
                    f"Contraindicated: eGFR {patient.egfr:g} is below {drug.renal_egfr_threshold:g}."
                )
                res.steps.append(
                    f"Renal check: eGFR {patient.egfr:g} < {drug.renal_egfr_threshold:g}, so the drug is blocked."
                )
                return res
            dose = dose * drug.renal_factor
            res.steps.append(
                f"Renal check: eGFR {patient.egfr:g} < {drug.renal_egfr_threshold:g}, "
                f"x {drug.renal_factor:g} = {dose:g} {drug.unit}."
            )
        else:
            res.steps.append(f"Renal check: eGFR {patient.egfr:g}, no adjustment needed.")

    # 4. Cap at max single dose.
    if dose > drug.max_single_dose:
        res.steps.append(f"Cap: {dose:g} exceeds max single dose, capped at {drug.max_single_dose:g} {drug.unit}.")
        dose = drug.max_single_dose

    # 5. Round down to a practical amount.
    rounded = _round_down(dose, drug.round_to)
    if rounded != dose:
        res.steps.append(f"Round down to nearest {drug.round_to:g} {drug.unit}: {rounded:g} {drug.unit}.")
    res.dose = rounded
    return res
