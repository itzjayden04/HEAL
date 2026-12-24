"""A patient's stay and services, and the knock-on updates when work changes.

Real hospital systems let staff choose: which bed or room (any bed on the board, not only the one the system
picked), room class up to a VIP suite, meals and diet, special care, extras for the patient and their family.
This module holds those choices (`Encounter.stay`, `Patient.profile`) and the forms for them, written in the step
spec language of app/forms.py so the web app draws them with the same controls as every other form.

It also does the follow-on work a change sets off (item 4 of the 2026-12-13 brief): a bed move books the clean of
the old bed, a new diet goes to the kitchen, an isolation flag reaches infection control, a booked theatre sends a
porter and holds the bed for after surgery, and whoever asked for a task hears when it moves.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import audit
from app.forms import parse
from app.models import Bed, Encounter, Patient, Task, Tier, User

# ---------------------------------------------------------------- the choices
ROOM_CLASSES = ["General ward", "Semi-private (2 beds)", "Private room", "VIP suite"]
DIETS = ["Normal", "Halal", "Vegetarian", "Diabetic", "Low salt", "Renal", "Soft", "Minced and moist", "Puree",
         "Clear fluids", "Nil by mouth"]
MEAL_EXTRAS = ["No beef", "No pork", "Vegan", "Gluten free", "Lactose free", "Extra portion", "Snacks between meals",
               "Thickened fluids", "Oral nutrition supplement", "Family brings food"]
SPECIAL_CARE = ["Isolation (contact)", "Isolation (droplet)", "Isolation (airborne)", "Fall risk", "Pressure-relief mattress",
                "Oxygen at the bed", "Cardiac monitor", "Bariatric bed", "Wheelchair", "Hoist", "Interpreter",
                "Chaperone", "Dementia support", "Spiritual or religious care", "Do not disturb at night"]
EXTRAS = ["Companion stays overnight", "Extra bed for companion", "Television", "Wi-Fi", "Daily newspaper",
          "Prayer mat and Qibla direction", "Fridge in room", "Private bathroom", "Visitor parking pass"]
PAYERS = ["Self pay", "Private insurance", "Government (MOH)", "Corporate panel", "SOCSO / PERKESO", "Charity or welfare fund"]
LANGUAGES = ["Malay", "English", "Mandarin", "Cantonese", "Hokkien", "Tamil", "Arabic", "Indonesian", "Other"]

STAY_SPEC: dict[str, str] = {
    "Room class": "c:" + "|".join(ROOM_CLASSES),
    "Diet": "c:" + "|".join(DIETS),
    "Meal needs": "?m:" + "|".join(MEAL_EXTRAS),
    "Special care": "?m:" + "|".join(SPECIAL_CARE),
    "Extras for patient and family": "?m:" + "|".join(EXTRAS),
    "Notes for the ward": "?l",
}
PROFILE_SPEC: dict[str, str] = {
    "IC or passport number": "?t",
    "Phone": "?t",
    "Address": "?l",
    "Next of kin": "?t",
    "Next of kin phone": "?t",
    "Relationship": "?c:Spouse|Parent|Child|Sibling|Friend|Guardian",
    "Payer": "?c:" + "|".join(PAYERS),
    "Insurance or panel number": "?t if Payer!=Self pay",
    "Preferred language": "?c:" + "|".join(LANGUAGES),
    "Religion": "?c:Islam|Buddhism|Christianity|Hinduism|Sikhism|None|Prefer not to say",
}


DISCHARGE_SPEC: dict[str, str] = {
    "Going to": "c:Home|Home with a care package|Family member's home|Nursing home|Rehabilitation unit|Another hospital|Hospice|Against medical advice",
    "Planned date": "date", "Planned time": "time",
    "Transport": "c:Own transport|Family picks up|Taxi or e-hailing|Hospital transport|Ambulance",
    "+Needs on the way": "?m:Wheelchair|Stretcher|Oxygen|Escort nurse if Transport=Ambulance",
    "Follow-up": "?c:None needed|Clinic in 1 week|Clinic in 2 weeks|Clinic in 4 weeks|Clinic in 3 months|GP review|Home visit",
    "Equipment at home": "?m:Walking frame|Wheelchair|Commode|Shower chair|Oxygen concentrator|Hospital bed",
    "Teaching done": "?m:Medicines|Wound care|Inhaler technique|Insulin|Diet|Warning signs|Mobility",
    "Notes for the family": "?l",
}


HANDOVER_SPEC: dict[str, str] = {
    "Resuscitation status": "c:Full resuscitation|DNACPR|Not yet discussed",
    "Mobility": "c:Independent|Needs one helper|Needs two helpers|Hoist|Bed rest",
    "Lines and tubes": "?m:Cannula|Central line|Urinary catheter|NG tube|Drain|Oxygen|Tracheostomy",
    "Watch for": "?m:Falls|Pressure injury|Confusion or delirium|Bleeding|Sepsis|Low blood sugar|Self-harm|Absconding",
    "Escalate if": "?m:NEWS 5 or more|Any single score of 3|New chest pain|New confusion|Low urine output|Blood sugar under 4",
    "Waiting on": "?m:Blood results|Imaging|Specialist review|Pharmacy|Physio|Social work|Family meeting",
}


def fields(spec: dict[str, str]) -> list[dict]:
    return [parse(h, s) for h, s in spec.items()]


# What the team that receives a request decides when it takes it on. Every value the asker or the system filled in
# is only a starting point: the receiving team can pick anything here. Keys are the request tool names (app/kit.py).
THEATRES = "c:Theatre 1|Theatre 2|Theatre 3|Theatre 4|Day surgery theatre|Obstetric theatre|Hybrid theatre"
FULFIL_SPEC: dict[str, dict[str, str]] = {
    "surgery.book_theatre": {
        "Theatre": THEATRES, "Date": "date", "Start time": "time", "Expected duration": "n:min:15-600",
        "List position": "c:First case|Second case|Third case|Last case|Add-on (emergency)",
        "Anaesthetist": "?t", "Scrub nurse": "?t",
        "After surgery": "c:Recovery then back to ward|Recovery then a new ward bed|ICU|HDU|Day case, home the same day",
        "Equipment and implants": "?m:Image intensifier (C-arm)|Laparoscopy stack|Microscope|Implants on site|Blood available|Cell saver|Specialist table",
        "Send a porter to collect the patient": "yn",
        "+Collect at": "time if Send a porter to collect the patient=Yes",
    },
    "bed.admission_request": {
        "Ward": "c:Ward 3A|Ward 3B|ICU|HDU|Isolation|Paediatric ward|Labour ward|Surgical ward|Private wing",
        "Admit under": "?t", "Expected stay": "c:Under 24 hours|1 to 3 days|4 to 7 days|Over a week",
        "Send a porter": "yn",
    },
    "beds.transfer_request": {
        "Move when": "c:Now|Within the hour|After the next meal|Tomorrow morning", "Escort": "c:None|Nurse|Nurse and doctor",
        "Send a porter": "yn",
    },
    "porter.request": {
        "Porter": "?t", "Pick-up time": "time", "Transport": "c:Walking|Wheelchair|Trolley|In bed|Carry",
        "Extra hands": "?c:One porter|Two porters|Porter and nurse",
    },
    "housekeeping.request": {
        "Cleaner": "?t", "Clean type": "c:Routine clean|Discharge clean|Terminal clean (isolation)|Spill only",
        "Ready by": "time",
    },
    "dietetics.diet_order": {"Kitchen note": "?l", "First meal": "c:Next meal|Breakfast|Lunch|Dinner|Snack round"},
    "ot.instrument_request": {"Set ready at": "time", "Sterile store location": "?t"},
    "dialysis.book_session": {"Machine": "c:Station 1|Station 2|Station 3|Station 4|Isolation station|Bedside (portable)",
                              "Date": "date", "Start time": "time"},
    "opd.book_followup": {"Clinic room": "?c:Room 1|Room 2|Room 3|Room 4|Telephone review|Video review",
                          "Date": "date", "Time": "time", "Doctor": "?t"},
}
# A "give" task from an approved medication order: the nurse records what happened, as on an eMAR.
FULFIL_SPEC["medication.give"] = {
    "Outcome": "c:Given|Given late|Not given",
    "Time given": "time if Outcome!=Not given",
    "Site": "?c:Left arm|Right arm|Left thigh|Right thigh|Abdomen|Buttock|Cannula|Oral|Other if Outcome!=Not given",
    "Reason not given": "c:Patient refused|Nil by mouth|Medicine not available|Held for a clinical reason|Patient off the ward|Vomited if Outcome=Not given",
    "Second nurse check": "?t",
}
MED_TASK = "medication.give"

FULFIL_DEFAULT: dict[str, str] = {"Who will do it": "?t", "When": "?time", "What was done": "?l"}
# Requests that put the patient in a bed somewhere: their form also offers the bed board.
BED_REQUESTS = {"surgery.book_theatre", "bed.admission_request", "beds.transfer_request"}


def fulfil_fields(tool: str | None) -> list[dict]:
    return fields(FULFIL_SPEC.get(tool or "", FULFIL_DEFAULT))


def task_tool(t: Task) -> str | None:
    """Which form a task gets: the request tool that made it, or the eMAR form for a medication order's give task."""
    pl = t.payload or {}
    return MED_TASK if pl.get("approval_id") else pl.get("from_tool")


# ---------------------------------------------------------------- who may change what
PATIENT_ROLES_EXCLUDED = {"housekeeping", "cssd", "biomedical", "stores", "quality"}
PROFILE_EDITORS = {"reception", "admin", "records_coder", "billing", "social_worker", "bed_manager", "ems_dispatcher"}


def can_see_patients(role: str) -> bool:
    return role not in PATIENT_ROLES_EXCLUDED


def can_edit_stay(role: str) -> bool:
    """Everyone who looks after a patient can set their room, meals and care, except porters (they only move people)."""
    return can_see_patients(role) and role not in {"porter", "records_coder", "billing"}


def can_edit_profile(role: str) -> bool:
    from app.hospital import ROLE_BY_NAME

    r = ROLE_BY_NAME.get(role)
    return role in PROFILE_EDITORS or (r is not None and r.group == "Nursing")


def _group(role: str) -> str | None:
    from app.hospital import ROLE_BY_NAME

    r = ROLE_BY_NAME.get(role)
    return r.group if r else None


def can_file_genotype(role: str) -> bool:
    """Doctors (the upload sits in Prescription: compare my plan), pharmacy, and the laboratories that make the report."""
    return _group(role) == "Doctors" or role in {"pharmacist", "lab_tech", "pathologist"}


def can_record_vitals(role: str) -> bool:
    """Doctors and nurses at the bedside, and the ambulance desk for readings phoned in, as with triage."""
    return _group(role) in ("Doctors", "Nursing") or role == "ems_dispatcher"


def can_give_handover(role: str) -> bool:
    return _group(role) == "Nursing"


def can_sign_note(role: str, who: str, note) -> bool:
    """The person who asked for the draft, or someone in the work type whose own agent wrote it."""
    from app.hospital import ROLE_BY_NAME

    r = ROLE_BY_NAME.get(role)
    # A work type's team is its own agent plus its extra agents (app/hospital.py manifest_rows), so a draft by a
    # borrowed agent belongs to the work type that borrowed it, not to the work type the agent came from.
    team = {r.agent[0], *r.extra_agents} if r is not None and role != "admin" else set()
    return note.requested_by == who or note.drafted_by_agent in team


# ---------------------------------------------------------------- knock-on work
def _now() -> datetime:
    return datetime.now(timezone.utc)


def give_team(db: Session, enc: Encounter | None) -> tuple[str, str]:
    """(work type, department) of the nurses who have the patient now: the ED until they are in a ward bed."""
    bed = db.get(Bed, enc.bed_id) if enc and enc.bed_id else None
    in_ed = enc is not None and enc.department == "ed" and (bed is None or bed.ward in ED_WARDS)
    return ("ed_nurse", "ed") if in_ed else ("ward_nurse", "ward")


def _role_dept(role: str) -> str:
    from app.hospital import ROLE_BY_NAME

    r = ROLE_BY_NAME.get(role)
    return r.dept if r else role


def new_task(db: Session, *, title: str, role: str, encounter_id: int | None, details: str, priority: str = "routine",
             requested_by: str, requested_by_user: str | None, because: str) -> Task:
    """A task HEAL raises by itself because something else changed. It says why, so nobody wonders where it came from."""
    t = Task(title=title[:200], department=_role_dept(role), assigned_role=role, encounter_id=encounter_id, status="pending",
             tier=Tier.T1.value, depends_on=[], payload={"details": details, "priority": priority, "requested_by": requested_by,
                                                          "requested_by_user": requested_by_user, "from_tool": "linked_update",
                                                          "because": because})
    db.add(t)
    db.flush()
    return t


def notify_person(db: Session, *, username: str | None, display: str | None, subject: str, body: str,
                  patient_id: int | None, priority: str = "normal") -> bool:
    """Tell one person (by username, or their display name for older tasks) in their Notifications, from HEAL."""
    from app import messages

    target = username
    if not target and display:
        target = db.scalar(select(User.username).where(User.display_name == display))
    if not target:
        return False
    try:
        messages.post(db, channel="personnel", target=target, subject=subject, body=body, priority=priority,
                      sender=None, sender_role=None, patient_id=patient_id)
        return True
    except ValueError:
        return False


def notify_team(db: Session, *, dept: str, subject: str, body: str, patient_id: int | None, priority: str = "normal") -> bool:
    from app import messages

    try:
        messages.post(db, channel="department", target=dept, subject=subject, body=body, priority=priority,
                      sender=None, sender_role=None, patient_id=patient_id)
        return True
    except ValueError:
        return False


def patient_of(db: Session, encounter_id: int | None) -> tuple[Encounter | None, Patient | None]:
    enc = db.get(Encounter, encounter_id) if encounter_id else None
    return enc, (db.get(Patient, enc.patient_id) if enc else None)


ED_WARDS = ("ED Resus", "ED Cubicles")  # every other ward's beds are inpatient beds


def move_bed(db: Session, enc: Encounter, bed_id: int, *, who: str, username: str, role: str) -> list[str]:
    """Put the patient in another bed. The old bed goes to cleaning and housekeeping gets the job."""
    done: list[str] = []
    new = db.get(Bed, bed_id)
    if new is None:
        raise ValueError("No such bed")
    if new.status == "blocked":
        raise ValueError(f"{new.label} is blocked (out of use). Pick another bed or ask the bed manager to unblock it.")
    if new.patient_id and new.patient_id != enc.patient_id:
        raise ValueError(f"{new.label} already has a patient")
    old = db.get(Bed, enc.bed_id) if enc.bed_id else None
    if old and old.id == new.id:
        return done
    was_dirty = new.status == "cleaning"
    new.status, new.patient_id = "occupied", enc.patient_id
    enc.bed_id = new.id
    if admit(enc, new):  # doses still to give follow the patient to the ward nurses
        for t in db.scalars(select(Task).where(Task.encounter_id == enc.id, Task.status != "done", Task.assigned_role == "ed_nurse")):
            if task_tool(t) == MED_TASK:
                t.assigned_role, t.department = "ward_nurse", "ward"
    stay = dict(enc.stay or {})
    if stay.get("reserved_bed_id") == new.id:
        stay.pop("reserved_bed_id")
    enc.stay = stay
    done.append(f"Moved to {new.ward} {new.label}")
    if old:
        old.status, old.patient_id = "cleaning", None
        new_task(db, title=f"Discharge clean: {old.ward} {old.label}", role="housekeeping", encounter_id=None,
                 details=f"The patient moved to {new.ward} {new.label}. Clean {old.label} for the next patient.",
                 requested_by=who, requested_by_user=username, because="bed move")
        done.append(f"Cleaning booked for {old.label}")
    if was_dirty:
        new_task(db, title=f"Finish clean before the patient arrives: {new.ward} {new.label}", role="housekeeping",
                 encounter_id=None, priority="urgent", details=f"{new.label} was still being cleaned when it was given to a patient.",
                 requested_by=who, requested_by_user=username, because="bed move")
        done.append(f"Urgent clean asked for {new.label}")
    audit.record(db, actor=who, actor_type="human", role=role, action="bed.assigned", entity="encounter", entity_id=enc.id,
                 tier=Tier.T1.value, details={"bed": new.label, "from": old.label if old else None})
    return done


def admit(enc: Encounter, bed: Bed) -> bool:
    """A patient in a ward bed is an inpatient, whichever screen put them there: they leave the ED lists and show on
    the ward and its Discharges page. True if this changed the visit."""
    if bed.ward in ED_WARDS or (enc.encounter_type == "inpatient" and enc.department != "ed"):
        return False
    enc.department, enc.encounter_type = "ward", "inpatient"
    if enc.status not in ("discharging", "discharged"):
        enc.status = "admitted"
    return True


def admit_placed(db: Session) -> int:
    """Visits put in a ward bed before admit() existed still say ED. Brings them in line on start; safe to repeat."""
    n = sum(admit(e, b) for e, b in db.execute(select(Encounter, Bed).join(Bed, Bed.id == Encounter.bed_id)
                                               .where(Encounter.department == "ed", Encounter.status != "discharged")))
    db.commit()
    return n


def reserve_bed(db: Session, enc: Encounter, bed_id: int | None, *, who: str, role: str) -> list[str]:
    """Hold a bed for later (after surgery, after a transfer). A held bed shows as reserved on the bed board."""
    stay = dict(enc.stay or {})
    prev = db.get(Bed, stay["reserved_bed_id"]) if stay.get("reserved_bed_id") else None
    if prev and (bed_id is None or prev.id != bed_id) and prev.status == "reserved":
        prev.status, prev.patient_id = "free", None
    if bed_id is None:
        stay.pop("reserved_bed_id", None)
        enc.stay = stay
        return ["Bed hold released"] if prev else []
    b = db.get(Bed, bed_id)
    if b is None:
        raise ValueError("No such bed")
    if b.status in ("occupied", "blocked") and b.patient_id != enc.patient_id:
        raise ValueError(f"{b.label} is {b.status}. Pick a free bed, or one being cleaned.")
    if b.id != enc.bed_id:
        b.status, b.patient_id = "reserved", enc.patient_id
    stay["reserved_bed_id"] = b.id
    enc.stay = stay
    audit.record(db, actor=who, actor_type="human", role=role, action="bed.reserved", entity="encounter", entity_id=enc.id,
                 tier=Tier.T1.value, details={"bed": b.label})
    return [f"Held {b.ward} {b.label}"]


def apply_stay(db: Session, enc: Encounter, answers: dict, *, who: str, username: str, role: str) -> list[str]:
    """Save room, meals, care and extras. A new diet goes to the kitchen; new isolation goes to infection control."""
    p = db.get(Patient, enc.patient_id)
    before = dict(enc.stay or {})
    after = dict(before)
    known = {f["name"] for f in fields(STAY_SPEC)}
    for k, v in answers.items():
        if k in known:
            if v in (None, "", []):
                after.pop(k, None)
            else:
                after[k] = v
    enc.stay = after
    done: list[str] = []
    name = p.full_name if p else "the patient"
    where = ""
    if enc.bed_id and (b := db.get(Bed, enc.bed_id)):
        where = f" ({b.ward} {b.label})"
    diet_now = (after.get("diet"), tuple(after.get("meal_needs") or []))
    if diet_now != (before.get("diet"), tuple(before.get("meal_needs") or [])) and after.get("diet"):
        extras = ", ".join(after.get("meal_needs") or [])
        new_task(db, title=f"Diet change: {after['diet']} for {name}{where}", role="food_services", encounter_id=enc.id,
                 details=f"From the next meal: {after['diet']}{f' ({extras})' if extras else ''}. Allergies: "
                         f"{', '.join(p.allergies) if p and p.allergies else 'none recorded'}.",
                 requested_by=who, requested_by_user=username, because="diet changed")
        done.append("Kitchen told about the diet")
    iso_before = {c for c in before.get("special_care") or [] if c.startswith("Isolation")}
    iso_after = {c for c in after.get("special_care") or [] if c.startswith("Isolation")}
    if iso_after - iso_before:
        notify_team(db, dept="infection_control", subject=f"Isolation started: {name}{where}",
                    body=f"{who} set {', '.join(sorted(iso_after - iso_before)).lower()} for {name}.",
                    patient_id=p.id if p else None, priority="urgent")
        done.append("Infection control told")
    if (after.get("room_class") != before.get("room_class")) and after.get("room_class") in ("Private room", "VIP suite"):
        notify_team(db, dept="billing", subject=f"Room upgrade: {after['room_class']} for {name}",
                    body=f"{who} set the room class to {after['room_class']}. Please confirm the deposit or panel cover.",
                    patient_id=p.id if p else None)
        done.append("Billing told about the room class")
    audit.record(db, actor=who, actor_type="human", role=role, action="stay.updated", entity="encounter", entity_id=enc.id,
                 tier=Tier.T1.value, details={"changed": sorted(k for k in after if after.get(k) != before.get(k))})
    return done


def task_moved(db: Session, t: Task, status: str, *, who: str) -> list[str]:
    """Whoever asked for a task hears when it starts or is done, in their Notifications."""
    pl = t.payload or {}
    asker, asker_user = pl.get("requested_by"), pl.get("requested_by_user")
    if not asker or asker == who:
        return []
    _, p = patient_of(db, t.encounter_id)
    word = {"in_progress": "started", "done": "done", "pending": "reopened"}.get(status)
    if not word:
        return []
    sent = notify_person(db, username=asker_user, display=asker, subject=f"Your request is {word}: {t.title}"[:200],
                         body=f"{who} marked it {word}." + (f" Patient: {p.full_name} ({p.mrn})." if p else ""),
                         patient_id=p.id if p else None)
    return [f"{asker} told"] if sent else []


# ---------------------------------------------------------------- discharge
DISCHARGE_STEPS = [
    ("Confirm medically fit for discharge", "ward", "ward_nurse", None, []),
    ("Reconcile take-home medications", "pharmacy", "pharmacist", None, []),
    ("Draft discharge summary", "ward", None, "ward_agent", [0]),
    ("Release bed and request cleaning", "ward", None, "liaison", [1, 2]),
]


def plan_discharge(db: Session, enc: Encounter, answers: dict, *, who: str, username: str, role: str) -> list[str]:
    """Start (or update) a discharge: the standard steps if there are none yet, the choices made, and the work they
    set off: transport, follow-up booking and equipment for home. Each choice is the ward's, from full lists."""
    done: list[str] = []
    have = list(db.scalars(select(Task).where(Task.encounter_id == enc.id)))
    if not any(t.title == DISCHARGE_STEPS[0][0] for t in have):
        made: list[Task] = []
        for title, dept, r, agent, deps in DISCHARGE_STEPS:
            t = Task(encounter_id=enc.id, title=title, department=dept, assigned_role=r, assigned_agent=agent, tier=Tier.T1.value,
                     status="blocked" if deps else "pending", depends_on=[made[i].id for i in deps],
                     payload={"requested_by": who, "requested_by_user": username, "from_tool": "discharge_plan"})
            db.add(t)
            db.flush()
            made.append(t)
        done.append("Discharge steps created")
    p = db.get(Patient, enc.patient_id)
    before = dict((enc.stay or {}).get("discharge") or {})
    names = {f["name"] for f in fields(DISCHARGE_SPEC)}
    after = {k: v for k, v in answers.items() if k in names and v not in (None, "", [])}
    stay = dict(enc.stay or {})
    stay["discharge"] = after
    enc.stay = stay
    when = " ".join(x for x in (after.get("planned_date"), after.get("planned_time")) if x)
    name = p.full_name if p else "the patient"
    changed = lambda k: after.get(k) != before.get(k) and after.get(k)  # noqa: E731
    if changed("transport") in ("Hospital transport", "Ambulance"):
        r = "ems_dispatcher" if after["transport"] == "Ambulance" else "porter"
        needs = ", ".join(after.get("needs_on_the_way") or [])
        new_task(db, title=f"Discharge transport for {name}" + (f" on {when}" if when else ""), role=r, encounter_id=enc.id,
                 details=f"{after['transport']} to {after.get('going_to', 'home').lower()}." + (f" Needs: {needs}." if needs else ""),
                 requested_by=who, requested_by_user=username, because="discharge plan")
        done.append("Transport booked")
    if changed("follow_up") and after["follow_up"] != "None needed":
        new_task(db, title=f"Book follow-up for {name}: {after['follow_up']}", role="reception", encounter_id=enc.id,
                 details="From the discharge plan.", requested_by=who, requested_by_user=username, because="discharge plan")
        done.append("Follow-up sent to reception")
    if after.get("equipment_at_home") and after.get("equipment_at_home") != before.get("equipment_at_home"):
        new_task(db, title=f"Equipment for home: {name}", role="occupational_therapist", encounter_id=enc.id,
                 details=", ".join(after["equipment_at_home"]) + (f". Needed by {when}." if when else "."),
                 requested_by=who, requested_by_user=username, because="discharge plan")
        done.append("Equipment request sent to OT")
    if enc.status not in ("discharging", "discharged"):
        enc.status = "discharging"
    audit.record(db, actor=who, actor_type="human", role=role, action="discharge.planned", entity="encounter", entity_id=enc.id,
                 tier=Tier.T1.value, details={"choices": after})
    return done
