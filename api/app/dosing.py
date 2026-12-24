"""Deterministic dosing from the formulary.

Same inputs always give the same dose. Each step is recorded so the UI can
show "how this was calculated" and the LLM can explain it without inventing numbers.

Three checks run before any dose is given: genes, kidneys, allergy. `DoseResult.checks` reports all three every
time, in that order, so a screen can say which one was clear, which was not run and why. Nothing here hides a
warning: a check that could not run says "not checked yet" rather than nothing at all.
"""

import math
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone

from app import pgx
from app.models import FormularyDrug, Patient


class DosingError(ValueError):
    pass


CHECK_KEYS = ("genes", "kidneys", "allergy")
_SKIPPED = ("skipped", "Not run: an earlier check already blocked this medicine.")

# An order HEAL cannot work out a dose for. It is held, not called unsafe: the medicine may be right, but
# nothing was derived, so nothing may be signed, verified or given off the back of it.
CANT_DOSE = "HEAL can't work out a dose for this order."
NO_DOSE_KIDNEYS = "No dose could be worked out, so the kidney dose was not checked."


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
    checks: list[dict] = field(default_factory=list)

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
            "checks": self.checks,
        }


def _round_down(value: float, step: float) -> float:
    if step <= 0:
        return value
    return round(math.floor(value / step + 1e-9) * step, 4)


# ---------------------------------------------------------------- how often a medicine is given
# One table for the whole app: app/doctor.py reads it from here, so a dose a day is counted the same way
# wherever it is checked.
FREQ_PER_DAY = [(r"every 4 h", 6), (r"every 6 h", 4), (r"every 8 h", 3), (r"every 12 h", 2),
                (r"every 24 h|once daily|daily", 1), (r"once", 1), (r"four times", 4), (r"three times", 3),
                (r"twice", 2)]


def per_day(freq: str) -> int:
    """Doses a day for a formulary frequency such as 'every 6 h PRN'. Unknown wording counts as one."""
    f = (freq or "").lower()
    return next((n for pat, n in FREQ_PER_DAY if re.search(pat, f)), 1)


# ---------------------------------------------------------------- allergies
# ONE allergy table for the whole app (this module, app/kit.py and app/doctor.py all read it). A PHARMACIST
# MUST REVIEW THIS TABLE before it is used for real care, and add what their formulary needs.
#
# It reads a medicine from its name, its class and its allergy_group, because formulary rows already in the
# database are never reseeded and most of them carry no allergy_group at all.
#
#   recorded    what the record may say, matched case-insensitively inside the recorded value. The front desk
#               options are in web/components/views/reception.tsx; imports and free text also land here.
#   classes     FormularyDrug.drug_class values this allergy covers (lower case).
#   names       word starts in the medicine's name this allergy covers.
#   groups      FormularyDrug.allergy_group values this allergy covers.
#   cross       other entries that share enough chemistry to be worth a second look: a caution for a human,
#               never a silent pass and never an automatic block.
#   instead_of  entries that do not apply when these words are recorded. "Codeine or opioid" is one front desk
#               option: it blocks codeine and leaves the other opioids as a caution.


@dataclass(frozen=True)
class AllergyEntry:
    key: str
    label: str                       # how the medicine is described back to the reader
    recorded: tuple[str, ...]
    classes: tuple[str, ...] = ()
    names: tuple[str, ...] = ()
    groups: tuple[str, ...] = ()
    cross: tuple[str, ...] = ()
    instead_of: tuple[str, ...] = ()


ALLERGY_TABLE: tuple[AllergyEntry, ...] = (
    AllergyEntry("penicillin", "a penicillin",
                 ("penicillin", "amoxicillin", "ampicillin", "augmentin", "co-amoxiclav", "piperacillin",
                  "cloxacillin", "benzylpenicillin"),
                 classes=("penicillin",),
                 names=("penicillin", "amoxicillin", "ampicillin", "piperacillin", "cloxacillin", "benzylpenicillin"),
                 groups=("penicillin",), cross=("cephalosporin",)),
    AllergyEntry("cephalosporin", "a cephalosporin",
                 ("cephalosporin", "cefalosporin", "ceftriaxone", "cefuroxime", "cefalexin", "cephalexin",
                  "cefazolin", "ceftazidime"),
                 classes=("cephalosporin",), names=("cef", "ceph"), groups=("cephalosporin",),
                 cross=("penicillin",)),
    AllergyEntry("nsaid", "an NSAID",
                 ("nsaid", "ibuprofen", "diclofenac", "naproxen", "mefenamic", "ketorolac", "indomethacin",
                  "celecoxib", "etoricoxib"),
                 classes=("nsaid",),
                 names=("ibuprofen", "diclofenac", "naproxen", "mefenamic", "ketorolac", "indomethacin",
                        "celecoxib", "etoricoxib"),
                 groups=("nsaid",)),
    AllergyEntry("aspirin", "aspirin",
                 ("aspirin", "acetylsalicylic"),
                 names=("aspirin", "acetylsalicylic"), cross=("nsaid",)),
    AllergyEntry("sulfa", "a sulfonamide",
                 ("sulfa", "sulpha", "sulfonamide", "sulphonamide", "co-trimoxazole", "cotrimoxazole", "bactrim",
                  "septrin", "sulfamethoxazole", "sulfasalazine"),
                 classes=("sulfonamide",),
                 names=("co-trimoxazole", "cotrimoxazole", "sulfamethoxazole", "sulfadiazine", "sulfasalazine"),
                 groups=("sulfa",)),
    AllergyEntry("codeine", "codeine",
                 ("codeine", "co-codamol", "cocodamol", "panadeine", "dihydrocodeine"),
                 names=("codeine",), groups=("codeine",), cross=("opioid",), instead_of=("opioid",)),
    AllergyEntry("opioid", "an opioid",
                 ("opioid", "opiate", "morphine", "tramadol", "fentanyl", "oxycodone", "pethidine", "methadone",
                  "buprenorphine"),
                 classes=("opioid",),
                 names=("morphine", "tramadol", "fentanyl", "oxycodone", "pethidine", "methadone", "buprenorphine",
                        "codeine"),
                 groups=("codeine",)),
)

ALLERGY_BY_KEY = {e.key: e for e in ALLERGY_TABLE}


def _covers(entry: AllergyEntry, drug: FormularyDrug) -> bool:
    """Is this medicine one of the ones that allergy covers?"""
    name = (drug.name or "").lower()
    if (drug.allergy_group or "").lower() in entry.groups:
        return True
    if (drug.drug_class or "").lower() in entry.classes:
        return True
    return any(re.search(rf"\b{re.escape(n)}", name) for n in entry.names)


def _recorded(patient: Patient) -> list[tuple[str, AllergyEntry | None]]:
    """Each recorded allergy with the table entry it means, or None when it is not a medicine group we know."""
    out: list[tuple[str, AllergyEntry | None]] = []
    for raw in patient.allergies or []:
        value = str(raw).strip()
        hits = [e for e in ALLERGY_TABLE if any(w in value.lower() for w in e.recorded)]
        dropped = {k for e in hits for k in e.instead_of}
        hits = [e for e in hits if e.key not in dropped]
        out += [(value, e) for e in hits] or [(value, None)]
    return out


def allergy_status(patient: Patient | None) -> str:
    """'recorded' (allergies on file), 'none_confirmed' (asked, none) or 'not_confirmed' (never asked)."""
    if patient is None:
        return "not_confirmed"
    if patient.allergies:
        return "recorded"
    return "none_confirmed" if (getattr(patient, "profile", None) or {}).get("allergies_confirmed") else "not_confirmed"


def allergy_check(drug: FormularyDrug, patient: Patient) -> tuple[str, str]:
    """(state, note) for the allergy check: blocked, caution, clear or not_checked."""
    blocks, cautions = [], []
    for value, entry in _recorded(patient):
        if entry is None:  # free text: block only when it names this very medicine
            low = value.lower()
            if len(low) >= 4 and (low in (drug.name or "").lower() or low in (drug.drug_class or "").lower()
                                  or low == (drug.allergy_group or "").lower()):
                blocks.append(f"Allergy: {value} is recorded and this is {drug.name}.")
            continue
        if _covers(entry, drug):
            blocks.append(f"Allergy: {value} is recorded and {drug.name} is {entry.label}.")
            continue
        near = next((ALLERGY_BY_KEY[k] for k in entry.cross if _covers(ALLERGY_BY_KEY[k], drug)), None)
        if near is not None:
            cautions.append(f"{value} allergy is recorded and {drug.name} is {near.label}: check what the "
                            f"reaction was before giving it.")
    if blocks:
        return "blocked", " ".join(blocks)
    if cautions:
        return "caution", " ".join(cautions)
    status = allergy_status(patient)
    if status == "recorded":
        return "clear", f"No match with the recorded allergies ({', '.join(patient.allergies)})."
    if status == "none_confirmed":
        return "clear", "No known allergies, confirmed."
    return "not_checked", "Allergies not confirmed with the patient yet."


# ---------------------------------------------------------------- genes and kidneys

def gene_check(drug: FormularyDrug, patient: Patient) -> tuple[str, str, list]:
    """(state, note, findings) for the gene check. Findings come from the CPIC rules in app/pgx.py."""
    findings = pgx.check(drug.name, getattr(patient, "pgx", None))
    if not findings:
        if not pgx.genes_for(drug.name):
            return "no_rule", "No gene rule for this medicine.", []
        return "clear", "Gene results on record, none of them blocks this medicine.", []
    note = " ".join(f.message for f in findings)
    worst = findings[0].severity
    return {"block": "blocked", "warn": "caution", "info": "not_checked"}[worst], note, findings


def kidney_check(drug: FormularyDrug, patient: Patient) -> tuple[str, str]:
    """(state, note) for the kidney check, from the formulary rule and the patient's eGFR."""
    if drug.renal_egfr_threshold is None or drug.renal_factor is None:
        return "no_rule", "No kidney dose rule for this medicine."
    if patient.egfr is None:
        return "not_checked", "No eGFR on record, so the kidney dose was not checked."
    if patient.egfr >= drug.renal_egfr_threshold:
        return "clear", f"eGFR {patient.egfr:g}, no dose change needed."
    if drug.renal_factor == 0:
        return "blocked", f"eGFR {patient.egfr:g} is below {drug.renal_egfr_threshold:g}, so this medicine is blocked."
    return "lowered", (f"eGFR {patient.egfr:g} is below {drug.renal_egfr_threshold:g}, so the dose is lowered "
                       f"(x {drug.renal_factor:g}).")


def _pack(genes: tuple[str, str], kidneys: tuple[str, str], allergy: tuple[str, str]) -> list[dict]:
    """The three checks as data, always all three, in the order a screen reads them."""
    if allergy[0] == "blocked":
        genes = kidneys = _SKIPPED
    elif genes[0] == "blocked":
        kidneys = _SKIPPED
    pairs = {"genes": genes, "kidneys": kidneys, "allergy": allergy}
    return [{"key": k, "state": pairs[k][0], "note": pairs[k][1]} for k in CHECK_KEYS]


def checks_for(drug: FormularyDrug, patient: Patient) -> list[dict]:
    """The three checks without working out a dose (so a missing weight cannot hide them)."""
    return _pack(gene_check(drug, patient)[:2], kidney_check(drug, patient), allergy_check(drug, patient))


# How loud each state is, loudest first. One list for the whole app, so no screen works out its own order.
# "Not checked yet" sits above "clear": a gap a reader must close is never quieter than a pass.
CHECK_RANK = ("blocked", "caution", "not_checked", "lowered", "clear", "no_rule", "skipped")


def worst_check(checks: list[dict]) -> dict:
    """The one check a reader must see first, when there is room for only one."""
    return min(checks, key=lambda c: CHECK_RANK.index(c["state"]) if c["state"] in CHECK_RANK else len(CHECK_RANK))


def _undosed(checks: list[dict]) -> list[dict]:
    """The same checks, for a medicine HEAL could not work out a dose for.

    The genes and the allergies were really checked; the kidney dose was not, because there is no dose to lower
    or to pass. A check that was never run must not come back as clear. A block stays a block.
    """
    return [{**c, "state": "not_checked", "note": NO_DOSE_KIDNEYS}
            if c["key"] == "kidneys" and c["state"] in ("clear", "lowered") else c for c in checks]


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


def safety_now(drug: FormularyDrug | None, patient: Patient | None, drafted_dose: float | None = None,
               *, own_dose: bool = False) -> dict:
    """The safety of an order that is already written, re-checked against the record as it stands now.

    Needs no database, so a route can fill it in on read. `own_dose` is for a dose the prescriber chose
    deliberately: the dose is then not compared with the formulary one.
    """
    checked_at = datetime.now(timezone.utc).isoformat()
    if drug is None or patient is None:
        note = "HEAL can't re-check this order."
        return {"blocked": True, "stale": False, "reasons": [note],
                "checks": [{"key": k, "state": "not_checked", "note": note} for k in CHECK_KEYS],
                "checked_at": checked_at}
    try:
        r = compute_dose(drug, patient)
    except DosingError as e:
        # No dose can be worked out: nothing was derived, so nobody may sign, verify or give it. Fail closed.
        reasons = [CANT_DOSE, str(e), *(x for x in block_reasons(drug, patient) if x != str(e))]
        return {"blocked": True, "stale": False, "reasons": reasons,
                "checks": _undosed(checks_for(drug, patient)), "checked_at": checked_at}
    reasons = list(r.warnings) if r.contraindicated else []
    stale = False
    if not reasons and not own_dose and drafted_dose is not None and r.dose is not None:
        if abs(float(drafted_dose) - r.dose) > 1e-6:
            stale = True
            reasons = [f"The record now gives {r.dose:g} {r.unit}, not {float(drafted_dose):g} {r.unit}."]
    return {"blocked": bool(r.contraindicated), "stale": stale, "reasons": reasons, "checks": r.checks,
            "checked_at": checked_at}


def compute_dose(drug: FormularyDrug, patient: Patient) -> DoseResult:
    res = DoseResult(drug=drug.name, dose=None, unit=drug.unit, route=drug.route, frequency=drug.frequency)

    # 1. Allergy check (hard stop), from the one allergy table above.
    allergy = allergy_check(drug, patient)
    res.steps.append(f"Allergy check: {allergy[1]}")
    if allergy[0] == "blocked":
        res.contraindicated = True
        res.warnings.append(allergy[1])
        res.checks = _pack(("", ""), ("", ""), allergy)
        return res
    if allergy[0] == "caution":
        res.warnings.append(allergy[1])

    # 1b. Gene check (CPIC rules in app/pgx.py): a "block" result stops like an allergy; a "warn" is flagged;
    # a gene with a rule and no result on record is reported too, so the gap is never silent.
    genes = gene_check(drug, patient)
    for f in genes[2]:
        res.warnings.append(f.message)
        if f.severity == "block":
            res.contraindicated = True
            res.steps.append(f"Gene check: {f.result}, so the drug is blocked ({f.rule_id}).")
        elif f.severity == "warn":
            res.steps.append(f"Gene check: {f.result}, flagged for the prescriber ({f.rule_id}).")
        else:
            res.steps.append(f"Gene check: {f.gene} not checked yet.")
    if not genes[2]:
        res.steps.append(f"Gene check: {genes[1]}")
    if res.contraindicated:
        res.checks = _pack(genes[:2], ("", ""), allergy)
        return res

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
    kidneys = kidney_check(drug, patient)
    if kidneys[0] == "not_checked":
        res.warnings.append("No eGFR on record; renal adjustment not checked.")
        res.steps.append("Renal check: eGFR unknown, flagged for review.")
    elif kidneys[0] == "blocked":
        res.contraindicated = True
        res.warnings.append(f"Contraindicated: eGFR {patient.egfr:g} is below {drug.renal_egfr_threshold:g}.")
        res.steps.append(f"Renal check: {kidneys[1]}")
        res.checks = _pack(genes[:2], kidneys, allergy)
        return res
    elif kidneys[0] == "lowered":
        dose = dose * drug.renal_factor
        res.steps.append(
            f"Renal check: eGFR {patient.egfr:g} < {drug.renal_egfr_threshold:g}, "
            f"x {drug.renal_factor:g} = {dose:g} {drug.unit}."
        )
    elif kidneys[0] == "clear":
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

    # 6. The daily maximum: this dose at the formulary frequency, against the maximum for a day.
    times = per_day(drug.frequency)
    if drug.max_daily_dose and rounded * times > drug.max_daily_dose:
        res.warnings.append(f"{rounded:g} {drug.unit} {drug.frequency} is {rounded * times:g} {drug.unit} a day, "
                            f"over the maximum of {drug.max_daily_dose:g}.")
        res.steps.append(f"Daily maximum: {rounded:g} x {times} = {rounded * times:g} {drug.unit} a day, "
                         f"over {drug.max_daily_dose:g} {drug.unit}.")
    else:
        res.steps.append(f"Daily maximum: {rounded * times:g} {drug.unit} a day" +
                         (f", within {drug.max_daily_dose:g} {drug.unit}." if drug.max_daily_dose else "."))

    res.checks = _pack(genes[:2], kidneys, allergy)
    return res
