"""A patient's story in time order, across every visit: arrivals, suggestions and sign-offs, jobs, documents,
gene results and messages. Read only. Built from tables HEAL already keeps, so nothing new is stored."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app import pgx
from app.models import Approval, AuditLog, ClinicalNote, Encounter, Message, Patient, Task

# Human actions from the audit log worth showing. Approvals, jobs and notes come from their own tables instead.
AUDIT_SHOWN = {
    "patient.registered": ("person_add", "Registered", "info"),
    "patient.genotype_recorded": ("genetics", "Gene results recorded", "info"),
    "vitals.recorded": ("monitor_heart", "Vitals recorded", "info"),
    "order.verified": ("verified", "Order verified by pharmacy", "ok"),
    "medication.given": ("medication", "Dose given", "ok"),
    "medication.given_unverified": ("medication", "Dose given before the pharmacy check", "warn"),
    "medication.not_given": ("block", "Dose not given", "warn"),
    "order.queried": ("help", "Pharmacy queried the order", "warn"),
    "order.query_answered": ("reply", "Prescriber answered the pharmacy query", "info"),
    "order.cancelled": ("cancel", "Order cancelled", "warn"),
    "order.blocked": ("gpp_bad", "Unsafe medicine blocked", "critical"),
    "report.signed": ("radiology", "Imaging report signed", "ok"),
    "bed.assigned": ("bed", "Bed assigned", "info"),
    "triage.set": ("emergency", "Triage level set", "info"),
    "discharge.planned": ("logout", "Discharge planned", "info"),
    "handover.given": ("sync_alt", "Shift handover given", "info"),
    "bed.reserved": ("event_seat", "Bed held", "info"),
    "stay.updated": ("room_service", "Room, meals or care updated", "info"),
    "patient.profile_updated": ("badge", "Front-desk details updated", "info"),
}


def _iso(t: datetime | None) -> str | None:
    if t is None:
        return None
    return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).isoformat()


def _words(s: str | None) -> str:
    return (s or "").replace("_", " ").replace(".", " ")


def build(db: Session, patient_id: int, limit: int = 80) -> dict:
    p = db.get(Patient, patient_id)
    if p is None:
        raise ValueError(f"No patient {patient_id}.")
    encs = list(db.scalars(select(Encounter).where(Encounter.patient_id == p.id)))
    enc_ids = [e.id for e in encs]
    items: list[dict] = []

    def add(at, kind, icon, title, detail=None, by=None, tone="info", ref=None):
        if at is not None:
            items.append({"at": _iso(at), "kind": kind, "icon": icon, "title": title, "detail": detail,
                          "by": by, "tone": tone, "ref": ref})

    for e in encs:
        add(e.arrived_at, "visit", "login", f"Arrived: {e.department.upper() if e.department == 'ed' else e.department}",
            e.chief_complaint, tone="info", ref=e.id)
        if e.status == "discharged":
            add(e.updated_at, "visit", "logout", "Discharged", None, tone="ok", ref=e.id)

    for a in db.scalars(select(Approval).where(Approval.patient_id == p.id)):
        what = (a.payload or {}).get("title") or _words(a.action).capitalize()
        add(a.created_at, "suggestion", "auto_awesome", f"Suggested: {what}", a.rationale, by=_words(a.requested_by_agent),
            tone="warn" if (a.payload or {}).get("warnings") else "info", ref=a.id)
        if a.decided_at:
            add(a.decided_at, "decision", "check_circle" if a.status == "approved" else "cancel",
                f"{a.status.capitalize()}: {what}", None, by=a.decided_by,
                tone="ok" if a.status == "approved" else "critical", ref=a.id)

    if enc_ids:
        for t in db.scalars(select(Task).where(Task.encounter_id.in_(enc_ids))):
            add(t.created_at, "task", "assignment", f"Job sent: {t.title}", _words(t.department), tone="info", ref=t.id)
            if t.status == "done":
                add(t.updated_at, "task", "task_alt", f"Job done: {t.title}", None, tone="ok", ref=t.id)
        for n in db.scalars(select(ClinicalNote).where(ClinicalNote.encounter_id.in_(enc_ids))):
            add(n.created_at, "note", "description", f"Drafted: {n.title}", None, by=_words(n.drafted_by_agent), ref=n.id)
            if n.signed_at:
                add(n.signed_at, "note", "draw", f"Signed: {n.title}", None, by=n.signed_by, tone="ok", ref=n.id)

    for m in db.scalars(select(Message).where(Message.patient_id == p.id, Message.parent_id.is_(None))):
        to = m.target if m.channel in ("department", "personnel") else m.channel
        add(m.created_at, "message", "mail", m.subject, f"To {_words(to)}", by=m.sender_name,
            tone="warn" if m.priority in ("urgent", "critical") else "info", ref=m.id)

    conds = [(AuditLog.entity == "patient") & (AuditLog.entity_id == p.id)]
    if enc_ids:
        conds.append((AuditLog.entity == "encounter") & AuditLog.entity_id.in_(enc_ids))
        # Doses given or missed are recorded against the give task.
        conds.append((AuditLog.entity == "task") & AuditLog.entity_id.in_(select(Task.id).where(Task.encounter_id.in_(enc_ids))))
    # Verification, pharmacy queries and signed reports are recorded against the order.
    conds.append((AuditLog.entity == "approval") & AuditLog.entity_id.in_(select(Approval.id).where(Approval.patient_id == p.id)))
    for log in db.scalars(select(AuditLog).where(or_(*conds), AuditLog.action.in_(AUDIT_SHOWN))):
        icon, title, tone = AUDIT_SHOWN[log.action]
        detail = None
        if log.action == "patient.genotype_recorded":
            res = (log.details or {}).get("results") or []
            detail = ", ".join(res)
            tone = "warn" if pgx.actionable([r for r in (p.pgx or []) if pgx.label(r) in res]) else "info"
        elif log.action.startswith("medication."):
            d = log.details or {}
            detail = f"{d.get('drug')}: " + (d.get("reason") or d.get("outcome") or "")
        elif log.action in ("report.signed", "order.queried"):
            d = log.details or {}
            detail = d.get("result") or ", ".join(d.get("reasons") or []) or None
        add(log.ts, "record", icon, title, detail, by=log.actor, tone=tone, ref=log.id)

    items.sort(key=lambda x: x["at"], reverse=True)
    return {"patient_id": p.id, "count": len(items), "items": items[:limit]}
