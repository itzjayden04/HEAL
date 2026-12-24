"""Tools for every department, built from app/hospital.py.

Four generic kinds cover most daily paperwork, so each new tool is a line of configuration:
    note     drafts a patient document from the record plus the user's own words
    doc      drafts team paperwork that may have no patient
    request  sends a job to another team's Task list
    suggest  drafts a clinical suggestion a named human must approve (T2)

The bespoke read-only tools below (worklists, census, watch lists) read real hospital state.
"""

import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.autonomy import tool
from app.hospital import DEPARTMENTS, KIT, ROLE_BY_NAME, Kit
from app.models import Approval, Bed, ClinicalNote, Encounter, Patient, Task, Tier
from app.tools import _draft, _patient_line, _vitals_line, triage_score

GUARD = ("Never invent findings, results, diagnoses, doses, codes or prices that are not in the facts. "
         "If something is missing, write 'not documented'.")


def _asker_username() -> str | None:
    """The signed-in person behind this request, so they hear back when the other team moves it (app/stay.py)."""
    from app.auth import _current

    u = _current.get()
    return u.username if u else None


def _facts(ctx, encounter_id: int | None) -> tuple[str, Encounter | None, Patient | None]:
    if encounter_id is None:
        return "", None, None
    enc = ctx.get(Encounter, int(encounter_id))
    if enc is None:
        raise ValueError(f"No visit {encounter_id}.")
    p = ctx.get(Patient, enc.patient_id)
    bed = ctx.get(Bed, enc.bed_id) if enc.bed_id else None
    signed = ctx.select(select(ClinicalNote).where(ClinicalNote.encounter_id == enc.id, ClinicalNote.status == "signed")
                        .order_by(ClinicalNote.created_at.desc()).limit(3))
    orders = ctx.select(select(Approval).where(Approval.encounter_id == enc.id, Approval.status == "approved"))
    lines = [
        f"Patient: {_patient_line(p)}",
        f"Visit: {enc.encounter_type} in {enc.department}, status {enc.status}" + (f", bed {bed.label} ({bed.ward})" if bed else ""),
        f"Presenting complaint: {enc.chief_complaint or 'not documented'}",
        f"Latest vitals: {_vitals_line(enc.vitals or {})}",
    ]
    if orders:
        lines.append("Signed orders: " + "; ".join(_order_line(a) for a in orders))
    for n in signed:
        lines.append(f"Signed {n.title}: {n.body[:400]}")
    return "\n".join(lines), enc, p


def _order_line(a: Approval) -> str:
    pl = a.payload or {}
    if a.action == "medication_order":
        return f"{pl.get('drug')} {pl.get('dose')} {pl.get('unit')} {pl.get('frequency', '')}".strip()
    if a.action == "imaging_order":
        rep = (pl.get("report") or {}).get("impression")
        return f"{pl.get('study')}" + (f" (report: {rep})" if rep else " (not reported)")
    return pl.get("title") or a.action.replace("_", " ")


def _template(headings: tuple[str, ...], details: str) -> str:
    """The offline draft: the headings, with the user's own words under the first one."""
    out = []
    for i, h in enumerate(headings):
        out.append(f"{h.upper()}:\n{details if i == 0 and details else 'not documented'}")
    return "\n\n".join(out)


def _from_answers(k: Kit, answers: dict | None) -> tuple[str, str] | None:
    """A step-by-step form was filled in: the document is the answers, word for word (app/forms.py)."""
    if not answers:
        return None
    from app import forms

    gaps = forms.missing(k, answers)
    if gaps:
        raise ValueError(f"Still to fill in: {', '.join(gaps)}.")
    return forms.compose(k, answers)


def _write(ctx, k: Kit, details: str, encounter_id: int | None, need_patient: bool, answers: dict | None = None) -> dict:
    if need_patient and encounter_id is None:
        raise ValueError("Pick the patient's visit first.")
    facts, enc, p = _facts(ctx, encounter_id)
    filled = _from_answers(k, answers)
    if filled:
        body, short = filled
        title = f"{k.display}: {p.full_name}" if p else f"{k.display}: {short[:60] or datetime.now().strftime('%d %b %H:%M')}"
        n = ClinicalNote(encounter_id=enc.id if enc else None, department=k.dept, kind=k.name.split(".", 1)[1], title=title,
                         body=body, drafted_by_agent=ctx.agent.name, requested_by=ctx.agent_for, status="draft")
        ctx.db.add(n)
        ctx.db.flush()
        return {"note_id": n.id, "title": title, "body": body, "status": "draft, waiting for your signature"}
    dept = DEPARTMENTS[k.dept][0]
    system = (f"You are the {dept} assistant in a hospital, drafting a {k.display.lower()} for a clinician to check and sign. "
              f"Use exactly these headings, each on its own line followed by a colon: {', '.join(k.headings)}. "
              f"Keep it short and clinical. {GUARD}")
    refs: list = []
    body = _draft(system, f"{facts}\nThe user's own words: {details or 'none given'}", _template(k.headings, details), 700,
                  topic=f"{k.display} {k.description} {details}", sources=refs)
    title = f"{k.display}: {p.full_name}" if p else f"{k.display}: {details[:60] or datetime.now().strftime('%d %b %H:%M')}"
    n = ClinicalNote(encounter_id=enc.id if enc else None, department=k.dept, kind=k.name.split(".", 1)[1], title=title,
                     body=body, drafted_by_agent=ctx.agent.name, requested_by=ctx.agent_for, status="draft")
    ctx.db.add(n)
    ctx.db.flush()
    return {"note_id": n.id, "title": title, "body": body, "status": "draft, waiting for your signature", "references": refs}


def _make(k: Kit):
    if k.kind == "note":
        def run(ctx, encounter_id: int, details: str = "", answers: dict | None = None) -> dict:
            return _write(ctx, k, details, encounter_id, True, answers)
    elif k.kind == "doc":
        def run(ctx, details: str = "", encounter_id: int | None = None, answers: dict | None = None) -> dict:
            if not details.strip() and not answers:
                raise ValueError("Fill in the form first.")
            return _write(ctx, k, details, encounter_id, False, answers)
    elif k.kind == "request":
        def run(ctx, details: str = "", encounter_id: int | None = None, priority: str = "routine", answers: dict | None = None) -> dict:
            filled = _from_answers(k, answers)
            if filled:
                body, short = filled
                details = short or details
                full = body
            else:
                full = details.strip()
            if not details.strip():
                raise ValueError("Say what is needed.")
            if priority not in ("routine", "urgent", "stat"):
                raise ValueError("Priority is routine, urgent or stat.")
            _, enc, p = _facts(ctx, encounter_id)
            dept, role = k.to
            title = f"{k.display}: {details.strip()}"[:200]
            if p:
                title = f"{title} ({p.full_name})"[:200]
            t = Task(title=title, department=dept, encounter_id=enc.id if enc else None, assigned_role=role,
                     assigned_agent=ctx.agent.name, status="pending", tier=Tier.T1.value,
                     payload={"details": full, "priority": priority, "requested_by": ctx.agent_for,
                              "requested_by_user": _asker_username(),
                              "from_tool": k.name, **({"answers": answers} if answers else {})})
            ctx.db.add(t)
            ctx.db.flush()
            to = ROLE_BY_NAME[role].label if role in ROLE_BY_NAME else DEPARTMENTS[dept][0]
            return {"task_id": t.id, "sent_to": to, "priority": priority}
    elif k.kind == "suggest":
        def run(ctx, encounter_id: int, details: str = "", answers: dict | None = None) -> dict:
            facts, enc, p = _facts(ctx, encounter_id)
            filled = _from_answers(k, answers)
            if filled:
                text, short = filled
                a = ctx.propose(action=k.action or k.name.replace(".", "_"),
                                payload={"title": f"{k.display.removeprefix('Suggest ').removeprefix('Draft ').capitalize()}: {short[:80]}",
                                         "text": text, "details": short, "kit": k.name, "answers": answers},
                                rationale=short[:300], patient_id=p.id, encounter_id=enc.id)
                return {"approval_id": a.id, "waiting_for": a.required_role.replace("_", " ")}
            if not details.strip():
                raise ValueError("Fill in the form first.")
            system = (f"You are a {DEPARTMENTS[k.dept][0]} assistant drafting a {k.display.lower()} for a doctor to approve "
                      f"or reject. Use these headings: {', '.join(k.headings)}. Base it on the clinician's own words. {GUARD}")
            refs: list = []
            text = _draft(system, f"{facts}\nClinician's request: {details}", _template(k.headings, details), 600,
                          topic=f"{k.display} {k.description} {details}", sources=refs)
            a = ctx.propose(action=k.action or k.name.replace(".", "_"),
                            payload={"title": f"{k.display.removeprefix('Suggest ').removeprefix('Draft ').capitalize()}: {details[:80]}",
                                     "text": text, "details": details, "kit": k.name, "references": refs},
                            rationale=details[:300], patient_id=p.id, encounter_id=enc.id)
            return {"approval_id": a.id, "waiting_for": a.required_role.replace("_", " ")}
    else:
        raise ValueError(k.kind)
    run.__name__ = k.name.replace(".", "_")
    run.__doc__ = k.description
    return run


for _k in KIT:
    tool(_k.name, Tier(_k.tier), approver_role=_k.approver)(_make(_k))


# ---------------------------------------------------------------- shared reads
def _my_role() -> str | None:
    from app.auth import _role

    return _role.get()


def _task_out(t: Task) -> dict:
    age = datetime.now(timezone.utc) - t.created_at if t.created_at else timedelta(0)
    return {"task_id": t.id, "title": t.title, "status": t.status, "priority": (t.payload or {}).get("priority", "routine"),
            "for_role": t.assigned_role, "encounter_id": t.encounter_id, "waiting_minutes": int(age.total_seconds() // 60)}


PRIORITY = {"stat": 0, "urgent": 1, "routine": 2}


@tool("tasks.worklist", Tier.T0)
def worklist(ctx, department: str | None = None) -> list[dict]:
    """Open jobs sent to your team, most urgent first, then oldest."""
    role = _my_role()
    dept = department or (ROLE_BY_NAME[role].dept if role in ROLE_BY_NAME else None)
    if not dept:
        raise ValueError("Which department?")
    rows = ctx.select(select(Task).where(Task.department == dept, Task.status != "done").order_by(Task.created_at))
    rows = [t for t in rows if not role or t.assigned_role in (None, role) or role == "admin"]
    return sorted((_task_out(t) for t in rows), key=lambda r: (PRIORITY.get(r["priority"], 2), -r["waiting_minutes"]))


@tool("notes.my_drafts", Tier.T0)
def my_drafts(ctx) -> list[dict]:
    """Documents your agent drafted for you that still need your signature."""
    rows = ctx.select(select(ClinicalNote).where(ClinicalNote.status == "draft", ClinicalNote.requested_by == ctx.agent_for)
                      .order_by(ClinicalNote.created_at.desc()))
    return [{"note_id": n.id, "title": n.title, "encounter_id": n.encounter_id, "drafted": n.created_at.isoformat()} for n in rows]


@tool("census.patients", Tier.T0)
def census(ctx, ward: str | None = None) -> list[dict]:
    """Patients in hospital now, optionally on one ward."""
    stmt = select(Encounter).where(Encounter.status != "discharged").order_by(Encounter.arrived_at)
    out = []
    for e in ctx.select(stmt):
        bed = ctx.get(Bed, e.bed_id) if e.bed_id else None
        if ward and (not bed or bed.ward != ward):
            continue
        p = ctx.get(Patient, e.patient_id)
        out.append({"encounter_id": e.id, "patient": p.full_name, "mrn": p.mrn, "where": f"{bed.ward} {bed.label}" if bed else e.department,
                    "status": e.status, "reason": e.chief_complaint})
    return out


# ---------------------------------------------------------------- department worklists
def _orders(ctx, action: str, done_key: str) -> list[dict]:
    rows = ctx.select(select(Approval).where(Approval.action == action, Approval.status == "approved").order_by(Approval.decided_at))
    out = []
    for a in rows:
        if (a.payload or {}).get(done_key):
            continue
        p = ctx.get(Patient, a.patient_id) if a.patient_id else None
        out.append({"order_id": a.id, "patient": p.full_name if p else None, "encounter_id": a.encounter_id,
                    "what": _order_line(a), "signed_by": a.decided_by, "signed_at": a.decided_at.isoformat() if a.decided_at else None})
    return out


@tool("radiology.worklist", Tier.T0)
def radiology_worklist(ctx) -> list[dict]:
    """Scans a doctor has ordered that still have no signed report, oldest first."""
    return _orders(ctx, "imaging_order", "report")


@tool("lab.worklist", Tier.T0)
def lab_worklist(ctx) -> list[dict]:
    """Lab tests a doctor has ordered, oldest first."""
    return _orders(ctx, "lab_order", "resulted")


@tool("bloodbank.worklist", Tier.T0)
def bloodbank_worklist(ctx) -> list[dict]:
    """Blood product requests a doctor has signed, oldest first."""
    return _orders(ctx, "blood_request", "issued")


# How each check state reads in a flag line. Same states as app/dosing.py, so this tool and the dose the
# prescriber signs can never disagree.
CHECK_WORDS = {"blocked": "Blocked", "caution": "Caution", "lowered": "Dose lowered",
               "not_checked": "Not checked yet", "skipped": "Not checked"}


@tool("pharmacy.safety_check", Tier.T0)
def safety_check(ctx, patient_id: int, drug_name: str) -> dict:
    """Check one drug against the patient's allergies, gene results and kidney function. Read only."""
    from app import pgx
    from app.dosing import allergy_status, checks_for
    from app.models import FormularyDrug

    p = ctx.get(Patient, patient_id)
    if p is None:
        raise ValueError(f"No patient {patient_id}.")
    drugs = ctx.select(select(FormularyDrug).where(FormularyDrug.name.ilike(f"%{drug_name.strip()}%")))
    if not drugs:
        raise ValueError(f"'{drug_name}' is not in the formulary.")
    out = []
    for d in drugs:
        checks = checks_for(d, p)
        flags = [f"{CHECK_WORDS[c['state']]}: {c['note']}" for c in checks if c["state"] in CHECK_WORDS]
        out.append({"drug": d.name, "checks": checks,
                    "flags": flags or ["no allergy, gene or kidney problem found"]})
    return {"patient": p.full_name, "allergies": p.allergies or [], "allergy_status": allergy_status(p),
            "genes": [pgx.label(r) for r in (p.pgx or [])], "egfr": p.egfr, "results": out}


@tool("ward.med_round", Tier.T0)
def med_round(ctx, ward: str | None = None) -> list[dict]:
    """Signed medicine orders for patients in ward beds, grouped by bed."""
    from app.dosing import allergy_status

    out = []
    for e in ctx.select(select(Encounter).where(Encounter.status != "discharged", Encounter.bed_id.is_not(None))):
        bed = ctx.get(Bed, e.bed_id)
        if bed.ward.startswith("ED") or (ward and bed.ward != ward):
            continue
        meds = ctx.select(select(Approval).where(Approval.encounter_id == e.id, Approval.action == "medication_order",
                                                 Approval.status == "approved"))
        p = ctx.get(Patient, e.patient_id)
        out.append({"bed": bed.label, "ward": bed.ward, "patient": p.full_name, "allergies": p.allergies or [],
                    # an empty list on its own reads as "no allergies": say whether anyone ever asked
                    "allergy_status": allergy_status(p),
                    "medicines": [_order_line(m) for m in meds] or ["none charted"]})
    return sorted(out, key=lambda r: (r["ward"], r["bed"]))


# ---------------------------------------------------------------- operations
@tool("beds.census", Tier.T0)
def bed_census(ctx) -> dict:
    """Beds by ward and status, and patients still waiting for a bed."""
    wards: dict[str, dict[str, int]] = {}
    for b in ctx.select(select(Bed)):
        w = wards.setdefault(b.ward, {"free": 0, "occupied": 0, "cleaning": 0, "blocked": 0})
        w[b.status] = w.get(b.status, 0) + 1
    waiting = []
    for t in ctx.select(select(Task).where(Task.department == "bed_management", Task.status != "done")):
        waiting.append(_task_out(t))
    for e in ctx.select(select(Encounter).where(Encounter.status == "waiting", Encounter.bed_id.is_(None))):
        p = ctx.get(Patient, e.patient_id)
        mins = int((datetime.now(timezone.utc) - e.arrived_at).total_seconds() // 60)
        waiting.append({"encounter_id": e.id, "title": f"{p.full_name} waiting in ED", "waiting_minutes": mins})
    return {"wards": wards, "waiting_for_bed": waiting}


@tool("housekeeping.cleaning_queue", Tier.T0)
def cleaning_queue(ctx) -> list[dict]:
    """Beds waiting for cleaning, plus cleaning jobs sent by the wards."""
    beds = [{"bed_id": b.id, "bed": b.label, "ward": b.ward} for b in
            ctx.select(select(Bed).where(Bed.status == "cleaning").order_by(Bed.updated_at))]
    jobs = [_task_out(t) for t in ctx.select(select(Task).where(Task.department == "housekeeping", Task.status != "done"))]
    return beds + jobs


@tool("housekeeping.mark_clean", Tier.T1)
def mark_clean(ctx, bed_id: int) -> dict:
    """Mark a cleaned bed as free so the next patient can have it."""
    b = ctx.get(Bed, int(bed_id))
    if b is None:
        raise ValueError(f"No bed {bed_id}.")
    if b.status != "cleaning":
        raise ValueError(f"{b.label} is {b.status}, not waiting for cleaning.")
    b.status = "free"
    return {"bed": b.label, "ward": b.ward, "status": "free"}


INFECTION_WORDS = ("tb", "tuberculosis", "covid", "measles", "chickenpox", "varicella", "influenza", "mrsa", "cre",
                   "diarrhoea", "vomiting and diarrhoea", "c. diff", "productive cough", "fever")


@tool("infection.isolation_watch", Tier.T0)
def isolation_watch(ctx) -> list[dict]:
    """Patients whose complaint suggests something catching and who are not in an isolation bed."""
    out = []
    for e in ctx.select(select(Encounter).where(Encounter.status != "discharged")):
        text = (e.chief_complaint or "").lower()
        hits = [w for w in INFECTION_WORDS if re.search(rf"\b{re.escape(w)}\b", text)]
        if not hits:
            continue
        bed = ctx.get(Bed, e.bed_id) if e.bed_id else None
        if bed and bed.bed_type == "isolation":
            continue
        p = ctx.get(Patient, e.patient_id)
        out.append({"encounter_id": e.id, "patient": p.full_name, "where": f"{bed.ward} {bed.label}" if bed else "waiting",
                    "complaint": e.chief_complaint, "why": ", ".join(hits)})
    return out


@tool("records.incomplete", Tier.T0)
def incomplete_records(ctx) -> list[dict]:
    """Visits with unsigned documents, and discharged visits with no signed discharge summary."""
    out: dict[int, dict] = {}
    for n in ctx.select(select(ClinicalNote).where(ClinicalNote.status == "draft", ClinicalNote.encounter_id.is_not(None))):
        r = out.setdefault(n.encounter_id, {"encounter_id": n.encounter_id, "missing": []})
        r["missing"].append(f"unsigned {n.title.split(':')[0].lower()}")
    for e in ctx.select(select(Encounter).where(Encounter.status == "discharged")):
        signed = ctx.select(select(ClinicalNote).where(ClinicalNote.encounter_id == e.id, ClinicalNote.kind == "discharge_summary",
                                                        ClinicalNote.status == "signed"))
        if not signed:
            out.setdefault(e.id, {"encounter_id": e.id, "missing": []})["missing"].append("no signed discharge summary")
    for r in out.values():
        e = ctx.get(Encounter, r["encounter_id"])
        r["patient"] = ctx.get(Patient, e.patient_id).full_name if e else None
    return list(out.values())


@tool("quality.overdue", Tier.T0)
def overdue(ctx, hours: int = 4) -> list[dict]:
    """Jobs still open after the given number of hours, worst first."""
    cutoff = datetime.now(timezone.utc) - timedelta(hours=int(hours))
    rows = ctx.select(select(Task).where(Task.status != "done", Task.created_at < cutoff).order_by(Task.created_at))
    return [{**_task_out(t), "team": DEPARTMENTS.get(t.department, (t.department,))[0]} for t in rows]


@tool("nursing.acuity", Tier.T0)
def acuity(ctx) -> list[dict]:
    """Inpatients per ward with their early warning score, sickest first."""
    out = []
    for e in ctx.select(select(Encounter).where(Encounter.status != "discharged", Encounter.bed_id.is_not(None))):
        bed = ctx.get(Bed, e.bed_id)
        score, _, reasons = triage_score(e.vitals or {})
        out.append({"ward": bed.ward, "bed": bed.label, "patient": ctx.get(Patient, e.patient_id).full_name,
                    "warning_score": score, "why": reasons})
    return sorted(out, key=lambda r: -r["warning_score"])


from app import calc, doctor, imaging_ai, precision, watch  # noqa: E402,F401  (role assistant calculators, doctors' second opinions, precision review, live watch lists)
