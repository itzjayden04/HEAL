"""Liaison's chat router: classify, score, split, order, then hand each request to one department agent.

Ideas carried over from MyTadbir's intent router and case manager:
  1. Intent classification to a department and agent           (classifier.py, catalog.py)
  2. Confidence scoring and ambiguity handling                  (ROUTE / VERIFY thresholds below)
  3. Multi-intent splitting: one request per intent             (each becomes a LiaisonRequest leaf)
  4. Run order for bundled requests                             (Intent.rank: open the folder before triage...)
  5. Context kept between messages                              (thread focus and a pending question)
  6. Ask instead of guessing                                    (missing fields, unknown patient, low confidence)
Liaison never acts itself: every request runs through run_tool, so the agent's tier decides what happens.
"""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.autonomy import AutonomyViolation, run_tool
from app.liaison.catalog import CAN_OPEN_CASES, INTENTS
from app.liaison.classifier import ROUTE_WORDS, Classified, Guess, classify, extract, match_drugs
from app.models import (Agent, Approval, Bed, Encounter, FormularyDrug, LiaisonMessage, LiaisonRequest,
                        LiaisonThread, MessageGroup, Patient, Task, User)

ROUTE = 0.75   # at or above: act
VERIFY = 0.50  # between: act on suggestions, but confirm before any write
FIELD_QUESTION = {
    "full_name": "What is the patient's full name?",
    "age": "How old are they?",
    "chief_complaint": "What brought them in?",
    "drug": "Which drug? I can only dose what is in the formulary.",
    "study": "Which study, for example CT head or chest X-ray?",
}
YES = re.compile(r"^\s*(y|yes|yeah|yep|ok|okay|confirm|go ahead|do it|sure)\b", re.I)
PRONOUN = re.compile(r"^\s*(him|her|them|he|she|they|his|hers|their|it|(the |this |same |that )*(patient|pt|one))\s*$", re.I)
CANCEL = re.compile(r"^\s*(no|nope|cancel|never ?mind|stop|forget it)\b", re.I)
ROLE_FOR = [  # who a free-text task goes to, by the words used
    (r"physio", "physio", "physiotherapist"), (r"occupational therap", "occ_therapy", "occupational_therapist"),
    (r"dieti[ct]ian", "dietetics", "dietitian"), (r"social work", "social_work", "social_worker"),
    (r"pharmac", "pharmacy", "pharmacist"), (r"radiolog|imaging", "radiology", "radiologist"),
    (r"porter|transport|ward|bed", "ward", "ward_nurse"), (r"reception|family|next of kin|relative|front desk", "reception", "reception"),
    (r"doctor|physician|consult", "ed", "ed_physician"), (r"nurse|vitals|obs\b", "ed", "ed_nurse"),
]


COMPLAINTS = ["Chest pain", "Shortness of breath", "Abdominal pain", "Fever", "Headache", "Fall or injury", "Weakness", "Vomiting"]
STUDIES = ["Chest X-ray", "CT head", "CT chest", "CT pulmonary angiogram", "CT abdomen", "Ultrasound abdomen", "X-ray wrist",
           "X-ray hip", "MRI brain"]
PRIORITY_WORDS = [(r"\b(critical|emergency|code blue|immediately|stat)\b", "critical"), (r"\b(urgent|asap|now|quickly)\b", "urgent"),
                  (r"\b(fyi|whenever|no rush|low priority)\b", "low")]


def new_thread(db: Session, role: str, user_name: str, user_id: int | None = None) -> LiaisonThread:
    t = LiaisonThread(id=f"LT-{secrets.token_hex(3).upper()}", role=role, user_name=user_name, user_id=user_id)
    db.add(t)
    db.commit()
    return t


def _request_id(db: Session) -> str:
    n = (db.scalar(select(func.count()).select_from(LiaisonRequest)) or 0) + 1
    return f"LX-{datetime.now(timezone.utc):%y}-{n:06d}"


def _open_encounter(db: Session, patient_id: int) -> Encounter | None:
    return db.scalar(select(Encounter).where(Encounter.patient_id == patient_id, Encounter.status != "discharged")
                     .order_by(Encounter.arrived_at.desc()))


_NAME_STOP = {"bin", "binti", "bt", "a/l", "a/p", "van", "de", "the", "and"}


def _match_patients(db: Session, text: str, ref: str | None) -> list[Patient]:
    patients = db.scalars(select(Patient)).all()
    hay = f" {(ref or '')} {text} ".lower()
    if (m := re.search(r"\bheal-[a-z]*\d+\b", hay)):  # HEAL-1004, and sample MRNs like HEAL-PGX1
        return [p for p in patients if p.mrn.lower() == m.group(0)]
    if (b := re.search(r"\bbed\s+([a-z0-9\-]+)", hay)):
        bed = db.scalar(select(Bed).where(func.lower(Bed.label) == b.group(1)))
        if bed and bed.patient_id:
            return [p for p in patients if p.id == bed.patient_id]
    full = [p for p in patients if p.full_name.lower() in hay]
    if full:
        return full
    found = []
    for p in patients:
        words = [w for w in p.full_name.lower().split() if len(w) >= 3 and w not in _NAME_STOP]
        if any(re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", hay) for w in words):
            found.append(p)
    return found


class Turn:
    """One message being handled: collects the leaves and keeps the thread context up to date."""

    def __init__(self, db: Session, thread: LiaisonThread, message: LiaisonMessage):
        self.db, self.thread, self.message = db, thread, message
        self.leaves: list[dict] = []
        self.drugs = list(db.scalars(select(FormularyDrug.name).order_by(FormularyDrug.name)))

    # ------------------------------------------------------------ helpers
    def leaf(self, g: Guess, status: str, summary: str, seq: int, *, verify: bool = False, patient: Patient | None = None,
             encounter_id: int | None = None, result: dict | None = None, note: str | None = None,
             frame: dict | None = None) -> dict:
        it = INTENTS[g.intent]
        req = LiaisonRequest(
            id=_request_id(self.db), thread_id=self.thread.id, message_id=self.message.id, seq=seq, intent=g.intent,
            text=g.text, department=it.department, agent=it.agent, tool=it.tool, tier=it.tier, confidence=g.confidence,
            verify_flag=verify, status=status, summary=summary, patient_id=patient.id if patient else None,
            encounter_id=encounter_id, result=result or {},
        )
        self.db.add(req)
        self.db.commit()
        out = {
            "ref": req.id, "seq": seq, "intent": g.intent, "label": it.label, "department": it.department, "agent": it.agent,
            "tool": it.tool, "tier": it.tier, "confidence": g.confidence, "verify": verify, "status": status,
            "summary": summary, "text": g.text, "patient_id": req.patient_id, "patient": patient.full_name if patient else None,
            "encounter_id": encounter_id, "approval_id": (result or {}).get("approval_id"),
            "task_id": (result or {}).get("task_id"), "note": note,
        }
        if frame:
            out["frame"] = frame
        self.leaves.append(out)
        return out

    def ask(self, g: Guess, seq: int, question: str, *, missing: list[str], patient: Patient | None = None,
            confirm: bool = False, candidates: list[Patient] | None = None, frame: dict | None = None) -> None:
        """Ask instead of guessing, with a small form in the chat (a frame) so the answer is a tap, not typing.
        One question at a time: a second one waits its turn behind the first."""
        if self.thread.pending:
            self.queue(g, seq, patient)
            return
        self.thread.pending = {"intent": g.intent, "text": g.text, "fields": g.fields, "missing": missing,
                               "confidence": g.confidence, "patient_id": patient.id if patient else None,
                               "confirm": confirm, "question": question}
        frame = frame or self.frame(g, missing, patient, candidates, confirm)
        self.leaf(g, "needs_input", question, seq, verify=confirm, patient=patient, frame=frame)

    def queue(self, g: Guess, seq: int, patient: Patient | None = None) -> None:
        """Hold a request until the open question is answered; run_rest() then picks it up by itself."""
        held = {"intent": g.intent, "text": g.text, "fields": g.fields, "confidence": g.confidence,
                "patient_ref": g.patient_ref, "patient_id": patient.id if patient else None}
        self.thread.pending = {**self.thread.pending, "rest": [*(self.thread.pending.get("rest") or []), held]}
        self.leaf(g, "queued", "Next up: I'll do this once you've answered the question above.", seq, patient=patient)

    def run_all(self, items: list[tuple[Guess, str | None, int | None]], first: int = 1) -> None:
        """Run requests in order. An open question holds back only what depends on it: requests for a patient whose
        folder isn't open yet, or ones with a question of their own (see ask)."""
        for seq, (g, note, patient_id) in enumerate(items, start=first):
            if (self.thread.pending or {}).get("intent") == "new_case":
                self.queue(g, seq)
            else:
                self.handle(g, seq, note, patient_id=patient_id)

    def run_rest(self, rest: list[dict]) -> None:
        """The question was answered: carry on with the requests that were waiting behind it."""
        self.settle_queue("answered")
        self.run_all([(Guess(r["intent"], r["text"], r["confidence"], dict(r["fields"]), r.get("patient_ref")), None,
                       r.get("patient_id")) for r in rest], first=2)

    def settle_queue(self, status: str) -> None:
        for r in self.db.scalars(select(LiaisonRequest).where(LiaisonRequest.thread_id == self.thread.id,
                                                              LiaisonRequest.status == "queued")):
            r.status = status
        self.db.commit()

    def frame(self, g: Guess, missing: list[str], patient: Patient | None, candidates: list[Patient] | None, confirm: bool) -> dict:
        it = INTENTS[g.intent]
        if confirm:
            facts = [[k.replace("_", " ").capitalize(), str(v)] for k, v in g.fields.items()
                     if k not in ("drug_options", "in_formulary") and v not in (None, "", [])]
            if patient:
                facts.insert(0, ["Patient", f"{patient.full_name} ({patient.mrn})"])
            return {"type": "confirm", "title": it.label, "facts": facts, "submit": "Yes, go ahead", "tier": it.tier}
        if "patient" in missing:
            if candidates:
                return {"type": "choose", "field": "patient_id", "title": "Which patient?",
                        "options": [{"value": p.id, "label": p.full_name, "hint": p.mrn} for p in candidates[:6]]}
            return {"type": "patient", "field": "patient_id", "title": "Which patient?"}
        fields = []
        for m in missing:
            if m == "full_name":
                fields.append({"name": "full_name", "label": "Full name", "type": "text", "required": True})
            elif m == "age":
                fields.append({"name": "age", "label": "Age", "type": "number", "unit": "years", "required": True})
            elif m == "chief_complaint":
                fields.append({"name": "chief_complaint", "label": "Reason for coming in", "type": "choice_text", "options": COMPLAINTS, "required": True})
            elif m == "drug":
                fields.append({"name": "drug", "label": "Medicine", "type": "select", "required": True,
                               "options": list(g.fields.get("drug_options") or self.drugs)})
            elif m == "study":
                fields.append({"name": "study", "label": "Study", "type": "choice_text", "options": STUDIES, "required": True})
        if g.intent == "new_case" and not g.fields.get("sex"):
            fields.append({"name": "sex", "label": "Sex", "type": "choice", "options": ["M", "F"], "required": False})
        return {"type": "fields", "title": it.label, "fields": fields, "submit": "Continue"}

    def solve(self, g: Guess, seq: int, note: str | None, patient_id: int | None) -> None:
        """T3: a request that acts on a patient or a machine. HEAL still never does the act itself, but instead of
        stopping there, the stronger model thinks it through and hands the clinician a worked plan, with the HEAL
        forms that cover the paperwork around it."""
        patient = self.db.get(Patient, patient_id) if patient_id else None
        if patient is None:
            found = _match_patients(self.db, g.text, g.patient_ref)
            patient = found[0] if len(found) == 1 else self.focus()
        enc = _open_encounter(self.db, patient.id) if patient else None
        refs: list = []
        plan = think_through(self.db, self.thread.role, g.text, patient, enc, sources=refs)
        offers = _features_for(self.thread.role, g.text)
        frame = {"type": "actions", "title": "Forms that fit", "options": offers} if offers else None
        if plan:
            self.leaf(g, "advised", plan, seq, patient=patient, encounter_id=enc and enc.id,
                      result={"plan": plan, "model": "reasoning", "references": refs}, note=note or "HEAL plans and documents this; a clinician does the act itself.",
                      frame=frame)
        else:
            self.leaf(g, "advised", "This acts on a patient or a machine, so a clinician does it directly. I couldn't reach "
                      "the reasoning model just now to work out a plan; the forms below cover the paperwork around it.",
                      seq, patient=patient, encounter_id=enc and enc.id, note=note, frame=frame)

    def run(self, agent_name: str, tool: str, **args):
        self.db.commit()  # thread context must not ride along inside a tier-restricted transaction
        agent = self.db.scalar(select(Agent).where(Agent.name == agent_name))
        if agent is None or not agent.enabled:
            raise AutonomyViolation(f"The {agent_name.replace('_', ' ')} is switched off by an administrator.")
        return run_tool(self.db, agent, tool, **args)

    def focus(self) -> Patient | None:
        if not self.thread.focus_encounter_id:
            return None
        enc = self.db.get(Encounter, self.thread.focus_encounter_id)
        return self.db.get(Patient, enc.patient_id) if enc else None

    # ------------------------------------------------------------ one request
    def handle(self, g: Guess, seq: int, note: str | None = None, *, confirmed: bool = False,
               patient_id: int | None = None) -> None:
        it = INTENTS[g.intent]
        if g.intent == "out_of_scope":
            self.solve(g, seq, note, patient_id)
            return

        # Which patient? Named, numbered or in a bed beats the one we were already talking about.
        patient = self.db.get(Patient, patient_id) if patient_id else None
        if patient is None and g.intent != "new_case":
            found = _match_patients(self.db, g.text, g.patient_ref)
            if len(found) > 1:
                names = " or ".join(p.full_name for p in found[:3])
                self.ask(g, seq, f"Which patient do you mean: {names}?", missing=["patient"], candidates=found)
                return
            patient = found[0] if found else (self.focus() if g.intent != "message" else None)
        if it.needs_patient and patient is None:
            self.ask(g, seq, "Which patient is this for? A name, MRN or bed is enough.", missing=["patient"])
            return

        missing = [f for f in it.required if f not in g.fields]
        if missing:
            q = FIELD_QUESTION[missing[0]]
            if missing[0] == "drug" and g.fields.get("drug_options"):
                q = f"Which one: {' or '.join(g.fields['drug_options'])}?"
            self.ask(g, seq, q, missing=missing, patient=patient)
            return
        verify = g.confidence < ROUTE
        self.confirmed = confirmed
        if it.tier == "T1" and verify and not confirmed and g.intent != "message":
            self.ask(g, seq, f"Just to check: do you want me to {it.label.lower()}? Say yes to go ahead.",
                     missing=[], patient=patient, confirm=True)
            return

        enc = _open_encounter(self.db, patient.id) if patient else None
        try:
            getattr(self, f"do_{g.intent}")(g, seq, patient, enc, verify, note)
        except AutonomyViolation as e:
            self.leaf(g, "refused", str(e), seq, patient=patient, encounter_id=enc and enc.id)
        except (ValueError, KeyError, TypeError) as e:
            self.db.rollback()
            self.leaf(g, "failed", f"That didn't work: {e}", seq, patient=patient, encounter_id=enc and enc.id)
        if patient and enc:
            self.thread.focus_encounter_id = enc.id

    # ------------------------------------------------------------ per intent
    def do_new_case(self, g, seq, _p, _e, verify, note):
        if self.thread.role not in CAN_OPEN_CASES:
            self.leaf(g, "refused", "Your role can't open case folders. Reception, ED or ward staff can.", seq)
            return
        f = g.fields
        r = self.run("reception_agent", "reception.register", full_name=str(f["full_name"]).strip().title()
                     if str(f["full_name"]).islower() else str(f["full_name"]).strip(), age=int(f["age"]),
                     chief_complaint=str(f["chief_complaint"]), sex=f.get("sex", "X"), weight_kg=f.get("weight_kg"),
                     allergies=f.get("allergies") or [])
        p = self.db.get(Patient, r["patient_id"])
        self.thread.focus_encounter_id = r["encounter_id"]
        allergy = f" Allergies noted: {', '.join(p.allergies)}." if p.allergies else ""
        self.leaf(g, "done", f"Opened a case folder for {p.full_name} ({p.mrn}) and added them to the ED waiting list.{allergy}",
                  seq, verify=verify, patient=p, encounter_id=r["encounter_id"], result=r, note=note)

    def do_triage(self, g, seq, p, enc, verify, note):
        if enc is None:
            raise ValueError(f"{p.full_name} has no open visit.")
        if not enc.vitals:
            r = self.run("liaison", "tasks.create", title=f"Record vitals for {p.full_name}", department="ed",
                         encounter_id=enc.id, assigned_role="ed_nurse")
            self.leaf(g, "waiting", "Triage needs vitals first, so I asked the ED nurse to record them. Ask again once they're in.",
                      seq, verify=verify, patient=p, encounter_id=enc.id, result=r, note=note)
            return
        r = self.run("triage_agent", "ed.suggest_triage", encounter_id=enc.id)
        self.leaf(g, "suggested", f"Suggested triage level {r['level']} (early warning score {r['score']}). An ED nurse confirms it.",
                  seq, verify=verify, patient=p, encounter_id=enc.id, result=r, note=note)

    def do_imaging(self, g, seq, p, enc, verify, note):
        if enc is None:
            raise ValueError(f"{p.full_name} has no open visit.")
        study = str(g.fields["study"])
        reason = str(g.fields.get("reason") or enc.chief_complaint or "Requested through Chat.")
        r = self.run("ed_scribe", "imaging.suggest_order", encounter_id=enc.id, study=study, reason=reason)
        self.leaf(g, "suggested", f"Suggested {study}. It goes to an ED physician to order.", seq, verify=verify,
                  patient=p, encounter_id=enc.id, result=r, note=note)

    def do_medication(self, g, seq, p, enc, verify, note):
        drug = next((d for d in self.drugs if d.lower() == str(g.fields["drug"]).lower()), None)
        if drug is None:
            self.leaf(g, "refused", f"{g.fields['drug']} isn't in the formulary, so I can't calculate a dose. "
                      "A doctor can prescribe it directly.", seq, patient=p, encounter_id=enc and enc.id)
            return
        r = self.run("pharmacy_agent", "pharmacy.suggest_dose", patient_id=p.id, drug_name=drug, encounter_id=enc and enc.id)
        if r.get("contraindicated"):
            text = f"Blocked {drug}: {' '.join(r.get('warnings') or [])} The suggestion is flagged for the doctor."
        else:
            text = (f"{drug} {r['dose']:g} {r['unit']} {r['route']} {r['frequency']}, calculated from the formulary. "
                    "A doctor signs it, then pharmacy verifies.")
        self.leaf(g, "suggested", text, seq, verify=verify, patient=p, encounter_id=enc and enc.id, result=r, note=note)

    def do_beds(self, g, seq, p, enc, verify, note):
        ward = g.fields.get("ward")
        beds = self.run("liaison", "beds.free", ward=ward)
        if not beds and ward:
            text = f"No free beds in {ward} right now."
        elif not beds:
            text = "No free beds anywhere right now."
        else:
            by: dict[str, list[str]] = {}
            for b in beds:
                by.setdefault(b["ward"], []).append(b["label"])
            text = f"{len(beds)} free: " + "; ".join(f"{w} {', '.join(ls[:4])}{f' and {len(ls) - 4} more' if len(ls) > 4 else ''}" for w, ls in by.items()) + "."
        self.leaf(g, "done", text, seq, verify=verify, patient=p, encounter_id=enc and enc.id,
                  result={"beds": beds[:20]}, note=note)

    def do_summary(self, g, seq, p, enc, verify, note):
        r = self.run("liaison", "patients.lookup", patient_id=p.id)
        e = r["encounter"]
        if not e:
            self.leaf(g, "done", f"{p.full_name} ({p.mrn}) has no open visit.", seq, patient=p)
            return
        waiting = self.db.scalar(select(func.count()).select_from(Approval).where(
            Approval.encounter_id == e["id"], Approval.status == "pending")) or 0
        open_tasks = self.db.scalar(select(func.count()).select_from(Task).where(
            Task.encounter_id == e["id"], Task.status != "done")) or 0
        bed = self.db.get(Bed, e["bed_id"]) if e["bed_id"] else None
        parts = [f"{p.full_name} ({p.mrn}) is {e['status'].replace('_', ' ')} in {e['department'].upper() if e['department'] == 'ed' else e['department']}"
                 + (f", bed {bed.label}" if bed else "") + ".",
                 f"Triage {e['triage_level']}." if e["triage_level"] else "Not triaged yet.",
                 f"Came in with {e['complaint'][0].lower() + e['complaint'][1:]}." if e["complaint"] else "",
                 "Vitals on file." if e["vitals"] else "No vitals yet.",
                 f"Allergies: {', '.join(r['allergies'])}." if r["allergies"] else "",
                 f"{waiting} suggestion{'s' if waiting != 1 else ''} waiting for sign-off, {open_tasks} open task{'s' if open_tasks != 1 else ''}."]
        self.leaf(g, "done", " ".join(x for x in parts if x), seq, patient=p, encounter_id=e["id"], result=r, note=note)

    def do_precision(self, g, seq, p, enc, verify, note):
        r = self.run("liaison", "precision.review", patient_id=p.id, drug_name=g.fields.get("drug"), question=g.text)
        text = f"{p.full_name} ({p.mrn}): " + " ".join(r["lines"]) + " Open the patient for the full card. The prescriber decides."
        leaf = self.leaf(g, "done", text, seq, patient=p, encounter_id=r.get("encounter_id"), result=r, note=note)
        # The tool's own data for the screen to draw. Never written by the language model.
        leaf["card"] = {"type": "precision", "checked_at": datetime.now(timezone.utc).isoformat(), "data": r}

    def do_discharge(self, g, seq, p, enc, verify, note):
        if enc is None:
            raise ValueError(f"{p.full_name} has no open visit.")
        r = self.run("liaison", "tasks.create", title=f"Start discharge paperwork for {p.full_name}", department="ward",
                     encounter_id=enc.id, assigned_role="ward_nurse")
        self.leaf(g, "done", "Sent the ward nurse a task to start discharge paperwork. The summary is drafted on the ward page.",
                  seq, verify=verify, patient=p, encounter_id=enc.id, result=r, note=note)

    def do_task(self, g, seq, p, enc, verify, note):
        title = str(g.fields.get("title") or g.text).strip()
        title = title[0].upper() + title[1:] if title else "Follow up"
        from app.hospital import ROLES

        owner = next((r for r in ROLES if r.role == g.fields.get("role")), None)  # a model's role counts only if it exists
        dept, role = (owner.dept, owner.role) if owner else (None, None)
        if not dept:
            for pat, d, r_ in ROLE_FOR:
                if re.search(pat, g.text, re.I):
                    dept, role = d, r_
                    break
        r = self.run("liaison", "tasks.create", title=title[:200], department=dept or "liaison",
                     encounter_id=enc and enc.id, assigned_role=role)
        who = (role or "the team").replace("_", " ")
        self.leaf(g, "done", f"Created a task for {who}: “{title[:120]}”.", seq, verify=verify, patient=p,
                  encounter_id=enc and enc.id, result=r, note=note)


def _message_draft(db: Session, text: str, fields: dict) -> dict:
    """Who a chat message is for and how urgent, read from the words. The person checks it in the frame before it goes."""
    from app import messages as M
    from app.hospital import ROLES

    low = f" {text.lower()} "
    out = {"channel": fields.get("channel"), "target": fields.get("target"), "priority": fields.get("priority")}
    if not out["channel"]:
        if re.search(r"\b(everyone|all staff|whole hospital|broadcast|announce)\b", low):
            out["channel"] = "general"
        else:
            for g in db.scalars(select(MessageGroup)):
                if g.name.lower() in low:
                    out["channel"], out["target"] = "group", str(g.id)
                    break
        if not out["channel"]:
            for r in sorted(ROLES, key=lambda r: -len(r.label)):
                if re.search(rf"\b{re.escape(r.label.lower())}s?\b", low) or re.search(rf"\b{re.escape(r.role.replace('_', ' '))}s?\b", low):
                    user = db.scalar(select(User).where(User.username == r.role))
                    if " the " + r.label.lower() in low and user is not None:
                        out["channel"], out["target"] = "personnel", user.username
                    else:
                        out["channel"], out["target"] = "department", r.dept
                    break
        if not out["channel"]:
            for d in M.departments():
                words = {d["label"].lower(), d["label"].lower().rstrip("s")} | ({d["key"].replace("_", " ")} if len(d["key"]) >= 3 else set())
                if any(re.search(rf"\b{re.escape(w)}\b", low) for w in words):
                    out["channel"], out["target"] = "department", d["key"]
                    break
    out["channel"] = out["channel"] or "department"
    if out["channel"] == "department" and not out["target"]:
        out["target"] = None
    if not out["priority"]:
        out["priority"] = next((p for pat, p in PRIORITY_WORDS if re.search(pat, low)), "normal")
    body = re.sub(r"^\s*(please\s+)?(send (a )?message( to)?|message|tell|notify|inform|let|broadcast|announce|page|alert)\s+(to\s+)?", "", text, flags=re.I).strip()
    # Drop the recipient the message opened with ("the pharmacy, ...", "everyone that ..."); the frame shows it instead.
    names = {"everyone", "all staff", "the team", "team", "staff", "all"}
    if out["channel"] == "department" and out["target"]:
        names |= {M.dept_label(out["target"]).lower(), str(out["target"]).replace("_", " ")}
    elif out["channel"] == "group" and out["target"]:
        g = db.get(MessageGroup, int(out["target"])) if str(out["target"]).isdigit() else None
        names |= {g.name.lower()} if g else set()
    elif out["channel"] == "personnel" and out["target"]:
        names |= {r.label.lower() for r in ROLES if r.role == out["target"]} | {str(out["target"]).replace("_", " ")}
    lead = re.match(r"^(?:the\s+)?([^,:;.]{1,48}?)(?:\s*[,:;.]\s*|\s+(?:that|to say|know that|know)\s+)(.+)$", body, flags=re.I | re.S)
    if lead and any(n and (n in lead.group(1).lower() or lead.group(1).lower().rstrip("s") in n) for n in names):
        body = lead.group(2).strip()
    else:
        for n in sorted((n for n in names if n), key=len, reverse=True):
            if (hit := re.match(rf"^(?:the\s+)?{re.escape(n)}s?\s+(?:that\s+)?(.+)$", body, flags=re.I | re.S)):
                body = hit.group(1).strip()
                break
    body = re.sub(r"^(?:(?:urgent|critical|asap|fyi|stat|emergency)\b[\s:,\-]*)+", "", body, flags=re.I).strip()
    body = re.sub(r"^that\s+", "", body, flags=re.I).strip()
    out["body"] = fields.get("body") or (body[:1].upper() + body[1:] if body else text)
    out["subject"] = fields.get("subject") or (out["body"][:70].rstrip(" ,.") + ("…" if len(out["body"]) > 70 else ""))
    return out


def _do_message(self: "Turn", g: Guess, seq: int, p, enc, verify, note):
    from app import messages as M

    draft = _message_draft(self.db, g.text, g.fields)
    user = self.db.get(User, self.thread.user_id) if self.thread.user_id else None
    if not getattr(self, "confirmed", False):
        g.fields.update(draft)
        frame = {"type": "message", "title": "Send a message", "submit": "Send", "draft": draft,
                 "can_broadcast": self.thread.role in M.BROADCASTERS, "patient_id": p.id if p else None}
        self.ask(g, seq, "Here's the message. Check who it goes to and how urgent it is, then send.", missing=[], patient=p,
                 confirm=True, frame=frame)
        return
    if user is None:
        raise ValueError("I can only send messages from a signed-in account.")
    if draft["channel"] == "general" and self.thread.role not in M.BROADCASTERS:
        raise ValueError("Only the administrator and team leads can post to everyone. Pick a department, person or group.")
    m = M.post(self.db, channel=draft["channel"], target=draft["target"], subject=draft["subject"], body=draft["body"],
               priority=draft["priority"], sender=user, sender_role=self.thread.role, patient_id=p.id if p else None)
    where = M.where_label(self.db, m)
    self.db.commit()
    self.leaf(g, "done", f"Sent to {where} ({draft['priority']}): “{draft['subject']}”.", seq, patient=p,
              encounter_id=enc and enc.id, result={"message_id": m.id, "where": where}, note=note)


Turn.do_message = _do_message  # type: ignore[attr-defined]


def _resume(turn: Turn, text: str, answer: dict | None = None) -> bool:
    """The thread was waiting on an answer. Returns True if this message was that answer."""
    pend = turn.thread.pending
    if not pend:
        return False
    if answer:
        return _resume_answer(turn, pend, answer)
    if CANCEL.match(text):
        _drop(turn, pend)
        return True
    g = Guess(pend["intent"], pend["text"], pend["confidence"], dict(pend["fields"]))
    missing = list(pend.get("missing") or [])
    patient_id = pend.get("patient_id")
    if pend.get("confirm"):
        if not YES.match(text):
            return False
        turn.thread.pending = None
        turn.handle(g, 1, confirmed=True, patient_id=patient_id)
        turn.run_rest(pend.get("rest") or [])
        return True
    if "patient" in missing:
        found = _match_patients(turn.db, text, None)
        if len(found) != 1:
            return False
        patient_id = found[0].id
        missing.remove("patient")
    else:
        got = extract(g.intent, f"patient {text}" if missing and missing[0] == "full_name" else text, turn.drugs)
        if missing and missing[0] not in got:  # a bare answer: "Ali Hassan", "54", "chest pain", "CT head"
            ans = text.strip(" .")
            if missing[0] == "age" and (m := re.search(r"\d{1,3}", ans)):
                got["age"] = int(m.group(0))
            elif missing[0] == "drug":
                opts = g.fields.get("drug_options") or turn.drugs
                hit = match_drugs(ans, opts) or [d for d in opts if any(
                    w in ROUTE_WORDS and ROUTE_WORDS[w] == d.split()[-1].upper() for w in ans.lower().split())]
                if len(hit) == 1:
                    got["drug"] = hit[0]
            elif missing[0] in {"full_name", "chief_complaint", "study"} and ans and not re.search(r"\d", ans if missing[0] == "full_name" else ""):
                got[missing[0]] = ans if missing[0] != "full_name" or not ans.islower() else ans.title()
        if not any(k in got for k in missing):
            return False
        g.fields.update({k: v for k, v in got.items() if k not in g.fields or k in missing})
    turn.thread.pending = None
    turn.handle(g, 1, patient_id=patient_id)
    turn.run_rest(pend.get("rest") or [])
    return True


def _drop(turn: Turn, pend: dict) -> None:
    """"Cancel" drops the open question and whatever was waiting behind it, and says so."""
    turn.thread.pending = None
    turn.settle_queue("cancelled")
    n = len(pend.get("rest") or [])
    also = f", and the {n} request{'s' if n != 1 else ''} waiting behind it" if n else ""
    turn.leaves.append({"status": "cancelled", "summary": f"OK, I've dropped that{also}.", "seq": 1, "intent": pend["intent"],
                        "label": INTENTS[pend["intent"]].label, "tier": INTENTS[pend["intent"]].tier})


def _resume_answer(turn: Turn, pend: dict, answer: dict) -> bool:
    """An answer from a frame in the chat: a tap or a small form, so nothing has to be parsed from words."""
    if answer.get("cancel"):
        _drop(turn, pend)
        return True
    g = Guess(pend["intent"], pend["text"], pend["confidence"], dict(pend["fields"]))
    patient_id = answer.get("patient_id") or pend.get("patient_id")
    got = {k: v for k, v in (answer.get("fields") or {}).items() if v not in (None, "", [])}
    if "age" in got:
        try:
            got["age"] = int(float(got["age"]))
        except (TypeError, ValueError):
            got.pop("age")
    g.fields.update(got)
    turn.thread.pending = None
    turn.handle(g, 1, confirmed=bool(answer.get("confirm")) and bool(pend.get("confirm")), patient_id=int(patient_id) if patient_id else None)
    turn.run_rest(pend.get("rest") or [])
    return True


def _route(turn: Turn, text: str) -> tuple[Classified | None, str | None]:
    """Classify and run one message. Returns the classification, or a clarifying question when nothing is usable."""
    db, thread = turn.db, turn.thread
    p = turn.focus()
    context = f"The clinician is talking about {p.full_name} ({p.mrn})." if p else ""
    cls = classify(text, turn.drugs, context)
    usable = [g for g in cls.guesses if g.confidence >= VERIFY]
    if not usable and len(cls.guesses) <= 1:
        # Never silently misroute a vague message: ask one question instead.
        best = cls.guesses[0] if cls.guesses else None
        q = cls.question or (f"Is this about {INTENTS[best.intent].label.lower()}? Add a little more detail and I'll route it."
                             if best else "Could you say a bit more about what you need?")
        return cls, q
    thread.pending = None
    turn.settle_queue("cancelled")  # a new request instead of an answer drops the old question and what waited on it
    guesses = cls.guesses  # weak guesses inside a bundle still run, with a verify flag
    ordered = sorted(guesses, key=lambda g: INTENTS[g.intent].rank)
    moved = [g for i, g in enumerate(ordered) if guesses.index(g) != i]
    # "Ceftriaxone and a CT head for Aiman": a request that names nobody is for the one patient the message names.
    named = _match_patients(db, text, None) if len(ordered) > 1 and not any(g.intent == "new_case" for g in ordered) else []
    items: list[tuple[Guess, str | None, int | None]] = []
    for g in ordered:
        note = None
        if g in moved and g.intent == "new_case":
            note = "Ran first so the other requests have a case folder to file into."
        elif g in moved and g.intent == "triage":
            note = "Triage runs before orders."
        ours = len(named) == 1 and (not g.patient_ref or PRONOUN.match(g.patient_ref)) and not _match_patients(db, g.text, None)
        items.append((g, note, named[0].id if ours else None))
    turn.run_all(items)
    return cls, None


def _reply(turn: Turn, cls: Classified | None, *, answer: str | None = None, docs: list[dict] | None = None,
           classifier: str | None = None) -> LiaisonMessage:
    leaves = turn.leaves
    if len(leaves) == 1:
        body = leaves[0]["summary"]
    elif leaves:
        body = f"I split that into {len(leaves)} requests:\n" + "\n".join(f"{i}. {l['summary']}" for i, l in enumerate(leaves, 1))
    else:
        body = ""
    data = {"classifier": classifier or (cls.classifier if cls else "follow-up"), "status": "routed", "leaves": leaves,
            "focus_encounter_id": turn.thread.focus_encounter_id}
    if answer:
        body = f"{answer}\n\n{body}".strip()
        data["answer"] = answer
        data["status"] = "answered" if not leaves else "routed"
    if docs:
        data["read"] = [d["name"] for d in docs]
    reply = LiaisonMessage(thread_id=turn.thread.id, author="liaison", text=body or "Done.", data=data)
    turn.db.add(reply)
    turn.db.commit()
    return reply


def _answer_from_library(db: Session, thread: LiaisonThread, text: str) -> LiaisonMessage | None:
    """Offline answer: quote the best-fitting section of the shared knowledge base, with its source."""
    from app import knowledge

    hits = knowledge.search(text, 3, thread.role)
    if not hits or hits[0]["score"] < LIBRARY_MIN:
        return None
    h = hits[0]
    body = h["text"] if len(h["text"]) <= 700 else h["text"][:700].rsplit(". ", 1)[0] + "."
    said = f"From HEAL's knowledge base, {h['title']} ({h['heading']}): {body}"
    reply = LiaisonMessage(thread_id=thread.id, author="liaison", text=said,
                           data={"classifier": "knowledge base", "status": "answered", "leaves": [], "answer": said,
                                 "sources": [knowledge.cite(x) for x in hits]})
    db.add(reply)
    db.commit()
    return reply


LIBRARY_MIN = 6.0  # BM25 score a section needs before Liaison quotes it on its own


# ---------------------------------------------------------------- documents (PDF, image and text attachments)
DOC_CHARS = 40_000      # all documents together, sent to DeepSeek
DOC_LOOKBACK = 6        # follow-up questions can use documents from this many recent user messages
DOC_SYSTEM = """You are HEAL Chat, the assistant inside HEAL, a hospital's operating system. A clinician attached \
documents. Their text was pulled out by a PDF reader or OCR, so it can contain reading errors.

Reply with JSON: {"answer": string, "request": string}

answer: reply to the clinician's message using only what the documents say. If they wrote nothing, give a short \
summary of what each document is and its key facts (patient, dates, findings, medicines, allergies, follow-up). \
Plain sentences, at most about 120 words, no markdown headings. Quote numbers exactly as written. If something \
they ask isn't in the documents, say so. Never decide doses, diagnoses or treatment; point out what a clinician \
should check, and mention it if the text looks garbled.

request: only when the clinician asks you to DO something HEAL can route, write it as one short plain request, \
filling in details from the documents. HEAL can: open a case for a new patient ("New patient Ali Hassan, 54M, \
chest pain"), suggest triage, suggest an imaging study, calculate a formulary dose, find free beds, summarise a \
patient, start discharge, or create a task for a team. Join several with "and". Otherwise "".
"""


def _doc_block(docs: list[dict]) -> str:
    out, left = [], DOC_CHARS
    for i, d in enumerate(docs, 1):
        body = (d.get("text") or "")[:max(left, 0)]
        left -= len(body)
        out.append(f"--- Document {i}: {d['name']} ({d['kind']}) ---\n{body or '(no readable text)'}")
    return "\n\n".join(out)


def _stub_answer(docs: list[dict]) -> str:
    parts = []
    for d in docs:
        t = re.sub(r"\s+", " ", d.get("text") or "").strip()
        if not t:
            parts.append(f"I couldn't find readable text in {d['name']}.")
            continue
        start = t[:220].rsplit(" ", 1)[0] + ("…" if len(t) > 220 else "")
        parts.append(f"{d['name']} starts: “{start}”")
    return " ".join(parts)


def _recent_docs(db: Session, thread: LiaisonThread) -> list[dict]:
    msgs = db.scalars(select(LiaisonMessage).where(LiaisonMessage.thread_id == thread.id, LiaisonMessage.author == "user")
                      .order_by(LiaisonMessage.id.desc()).limit(DOC_LOOKBACK)).all()
    for m in msgs:
        if (m.data or {}).get("attachments"):
            return m.data["attachments"]
    return []


def _answer_from_docs(text: str, docs: list[dict]) -> tuple[str, str, str]:
    """(answer, request to route, classifier name). The LLM only reads and drafts; routing still runs through tiers."""
    from app.llm import get_llm

    llm = get_llm()
    out = llm.complete_json(DOC_SYSTEM, f"Clinician's message: {text or '(none, they only attached the files)'}\n\n{_doc_block(docs)}",
                            max_tokens=700)
    if isinstance(out, dict) and isinstance(out.get("answer"), str) and out["answer"].strip():
        req = out.get("request") if isinstance(out.get("request"), str) else ""
        return out["answer"].strip(), req.strip()[:500], "deepseek"
    return _stub_answer(docs), "", "offline"


def _features_for(role: str, text: str) -> list[dict]:
    """Forms on this person's own agent that fit what they asked for, best first."""
    from app.assistants import assistant_manifest

    stop = {"the", "and", "for", "with", "this", "that", "please", "can", "you", "want", "need", "patient", "make", "write", "do", "get", "a", "an", "my"}
    words = [w for w in re.findall(r"[a-z]{3,}", text.lower()) if w not in stop]
    if not words:
        return []
    scored = []
    for f in assistant_manifest(role)["features"]:
        if f.get("unavailable"):
            continue
        title, blurb = f["title"].lower(), f["blurb"].lower()
        score = sum(2 for w in words if w in title) + sum(1 for w in words if w in blurb)
        if score >= 2:
            scored.append((score, f))
    scored.sort(key=lambda x: -x[0])
    return [{"label": f["title"], "hint": f["blurb"], "tool": f["tool"], "view": f["view"]} for _, f in scored[:3]]


SOLVE_SYSTEM = """You are HEAL Chat, the assistant inside HEAL, a hospital's operating system, talking to a qualified \
staff member. They asked for something that acts directly on a patient or a machine (a procedure, giving a drug, \
changing a device, consent, certifying death). HEAL itself never performs or triggers such an act, but you must \
still solve the problem for them: think it through and give the clinician a practical, worked plan they can act on.

Write plain text, no markdown headings, at most about 250 words:
1. One line: what this is and who does it (which role).
2. Before: the checks, numbered (indications, contraindications, allergies, consent, equipment, monitoring), using \
the patient facts given; say which facts are missing and matter.
3. Steps: the procedure or action at the level a senior colleague would brief it, numbered, following standard \
guidance (name it, e.g. local protocol, resuscitation council, manufacturer instructions).
4. After: monitoring, documentation and hand-off.
5. Red flags: when to stop and call for senior help.
Doses only from standard references, always with the rule used (mg/kg, max) and "check against the formulary". \
Never invent patient facts. If the request is unsafe or unclear, say so and say what would make it safe."""

THINK_SYSTEM = """You are HEAL Chat, the assistant inside HEAL, a hospital's operating system. The staff member asked \
something the quick routing couldn't place. Think it through and solve it: give a direct, practical answer or plan \
in plain text (at most about 200 words, numbered steps when there are steps). You can explain processes, work out \
how to handle a situation, and say which HEAL forms or teams to use. For a real patient's diagnosis, dose or \
treatment, give your reasoning as advice for the clinician to confirm, never as a decision. If facts are missing, \
say which ones and what you'd assume."""


def _patient_facts(patient: Patient | None, enc: Encounter | None) -> str:
    """De-identified facts only: no name or MRN goes to the model."""
    if patient is None:
        return "No patient selected."
    from app.precision import _age

    age = _age(patient)
    bits = [f"Age {age}" if age is not None else "", f"sex {patient.sex}",
            f"allergies: {', '.join(patient.allergies) if patient.allergies else 'none recorded'}"]
    if enc is not None:
        if enc.chief_complaint:
            bits.append(f"presenting with: {enc.chief_complaint}")
        if enc.vitals:
            bits.append("latest vitals: " + ", ".join(f"{k.upper()} {v}" for k, v in enc.vitals.items()))
        bits.append(f"department: {enc.department}")
    return "; ".join(b for b in bits if b) + "."


def think_through(db: Session, role: str, text: str, patient: Patient | None = None, enc: Encounter | None = None,
                  system: str | None = None, sources: list | None = None) -> str | None:
    """Ask the stronger DeepSeek model, thinking on, with the shared knowledge base's best passages as reference.
    None when there is no model or it fails. The passages used are added to `sources`."""
    from app import knowledge
    from app.llm import get_llm

    if patient is not None:  # the name and MRN stay in HEAL
        for bit in sorted({patient.full_name, *patient.full_name.split(), patient.mrn}, key=len, reverse=True):
            if len(bit) > 2:
                text = re.sub(rf"\b{re.escape(bit)}\b", "the patient", text, flags=re.I)
        text = re.sub(r"(the patient\s*)+", "the patient ", text).strip()
    user = f"Staff role: {role.replace('_', ' ')}\nPatient: {_patient_facts(patient, enc)}\nRequest: {text}"
    grounded, used = knowledge.ground(system or SOLVE_SYSTEM, text, role=role, k=5)
    out = get_llm().think(grounded, user)
    if out and sources is not None:
        sources.extend(used)
    return out


GENERAL_SYSTEM = """You are HEAL Chat, the assistant inside HEAL, a hospital's operating system. Answer the staff member's question briefly (at most about 100 words, plain sentences). You can explain hospital processes, terms, guidelines and how to use HEAL. Prefer what the reference passages say, and don't write [K1]-style markers: HEAL shows the sources under your answer. Never decide a diagnosis, dose or treatment for a real patient; say which clinician or HEAL form should do that. If you don't know, say so."""


def chat(db: Session, thread: LiaisonThread, text: str, attachments: list[dict] | None = None,
         answer: dict | None = None) -> LiaisonMessage:
    text = text.strip()[:2000]
    docs = [{"name": a["name"], "kind": a["kind"], "text": (a.get("text") or "")[:20_000]} for a in (attachments or [])]
    user_msg = LiaisonMessage(thread_id=thread.id, author="user", text=text,
                              data={"attachments": docs} if docs else {})
    db.add(user_msg)
    # Any question Liaison was still waiting on is settled by this message: answered, or dropped on "cancel".
    dropped = bool(answer and answer.get("cancel")) or (not answer and bool(CANCEL.match(text)))
    for r in db.scalars(select(LiaisonRequest).where(LiaisonRequest.thread_id == thread.id, LiaisonRequest.status == "needs_input")):
        r.status = "cancelled" if dropped else "answered"
    db.commit()
    turn = Turn(db, thread, user_msg)

    if docs:
        answer, request, used = _answer_from_docs(text, docs)
        cls = None
        if request:
            cls, _q = _route(turn, request)  # a vague request just isn't routed; the answer still stands
        elif used == "offline" and text and not text.rstrip().endswith("?"):
            cls, _q = _route(turn, text)
        return _reply(turn, cls, answer=answer, docs=docs, classifier=f"{used} · read {len(docs)} file{'s' if len(docs) != 1 else ''}")

    cls: Classified | None = None
    if not _resume(turn, text, answer):
        cls, question = _route(turn, text)
        if question:
            # Not something Liaison routes itself: point to the forms on this person's agent that fit, or answer it.
            offers = _features_for(thread.role, text)
            if offers:
                reply = LiaisonMessage(thread_id=thread.id, author="liaison",
                                       text="That's a step-by-step form on your agent. Open it here:",
                                       data={"classifier": cls.classifier, "status": "offered", "leaves": [],
                                             "frame": {"type": "actions", "title": "Forms that fit", "options": offers}})
                db.add(reply)
                db.commit()
                return reply
            from app.llm import get_llm

            llm = get_llm()
            if getattr(llm, "name", "stub") != "stub" and not _recent_docs(db, thread):
                # Nothing routable: don't give up. A short question gets the quick model; anything longer or harder
                # goes to the stronger model with thinking on.
                hard = len(text.split()) >= 12 or bool(re.search(r"\b(how (do|should|can) (i|we)|plan|what should|solve|manage|handle|why)\b", text, re.I))
                refs: list = []
                said = think_through(db, thread.role, text, turn.focus(), None, THINK_SYSTEM, sources=refs) if hard else None
                if not said:
                    from app import knowledge

                    grounded, refs = knowledge.ground(GENERAL_SYSTEM, text, role=thread.role, k=4)
                    said = llm.complete(grounded, text, max_tokens=260).strip()
                if said:
                    reply = LiaisonMessage(thread_id=thread.id, author="liaison", text=said,
                                           data={"classifier": f"deepseek · {'reasoning' if hard else 'general'}", "status": "answered",
                                                 "leaves": [], "answer": said, "sources": refs})
                    db.add(reply)
                    db.commit()
                    return reply
            elif not _recent_docs(db, thread):
                # No language model: answer from the knowledge base itself when a section clearly fits.
                reply = _answer_from_library(db, thread, text)
                if reply is not None:
                    return reply
            earlier = _recent_docs(db, thread)
            if earlier:  # a follow-up about a file sent a moment ago
                answer, request, used = _answer_from_docs(text, earlier)
                if request:
                    _route(turn, request)
                return _reply(turn, cls, answer=answer, docs=earlier, classifier=f"{used} · from earlier file")
            reply = LiaisonMessage(thread_id=thread.id, author="liaison", text=question,
                                   data={"classifier": cls.classifier, "status": "needs_clarification", "leaves": []})
            db.add(reply)
            db.commit()
            return reply
    return _reply(turn, cls)
