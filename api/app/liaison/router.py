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
                        LiaisonThread, Patient, Task)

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
CANCEL = re.compile(r"^\s*(no|nope|cancel|never ?mind|stop|forget it)\b", re.I)
ROLE_FOR = [  # who a free-text task goes to, by the words used
    (r"pharmac", "pharmacy", "pharmacist"), (r"radiolog|imaging", "radiology", "radiologist"),
    (r"porter|transport|ward|bed", "ward", "ward_nurse"), (r"reception|family|next of kin|relative|front desk", "reception", "reception"),
    (r"doctor|physician|consult", "ed", "ed_physician"), (r"nurse|vitals|obs\b", "ed", "ed_nurse"),
]


def new_thread(db: Session, role: str, user_name: str) -> LiaisonThread:
    t = LiaisonThread(id=f"LT-{secrets.token_hex(3).upper()}", role=role, user_name=user_name)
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
    if (m := re.search(r"heal-\d+", hay)):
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
             encounter_id: int | None = None, result: dict | None = None, note: str | None = None) -> dict:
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
        self.leaves.append(out)
        return out

    def ask(self, g: Guess, seq: int, question: str, *, missing: list[str], patient: Patient | None = None,
            confirm: bool = False) -> None:
        self.thread.pending = {"intent": g.intent, "text": g.text, "fields": g.fields, "missing": missing,
                               "confidence": g.confidence, "patient_id": patient.id if patient else None,
                               "confirm": confirm, "question": question}
        self.leaf(g, "needs_input", question, seq, verify=confirm, patient=patient)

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
            self.leaf(g, "refused", "I can't do that. HEAL never acts on a patient or a machine; a clinician has to do it directly.", seq)
            return

        # Which patient? Named, numbered or in a bed beats the one we were already talking about.
        patient = self.db.get(Patient, patient_id) if patient_id else None
        if patient is None and g.intent != "new_case":
            found = _match_patients(self.db, g.text, g.patient_ref)
            if len(found) > 1:
                names = " or ".join(p.full_name for p in found[:3])
                self.ask(g, seq, f"Which patient do you mean: {names}?", missing=["patient"])
                return
            patient = found[0] if found else self.focus()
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
        if it.tier == "T1" and verify and not confirmed:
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
        reason = str(g.fields.get("reason") or enc.chief_complaint or "Requested through Liaison.")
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
        dept, role = g.fields.get("department"), g.fields.get("role")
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


def _resume(turn: Turn, text: str) -> bool:
    """The thread was waiting on an answer. Returns True if this message was that answer."""
    pend = turn.thread.pending
    if not pend:
        return False
    if CANCEL.match(text):
        turn.thread.pending = None
        turn.db.commit()
        turn.leaves.append({"status": "cancelled", "summary": "OK, I've dropped that.", "seq": 1, "intent": pend["intent"],
                            "label": INTENTS[pend["intent"]].label, "tier": INTENTS[pend["intent"]].tier})
        return True
    g = Guess(pend["intent"], pend["text"], pend["confidence"], dict(pend["fields"]))
    missing = list(pend.get("missing") or [])
    patient_id = pend.get("patient_id")
    if pend.get("confirm"):
        if not YES.match(text):
            return False
        turn.thread.pending = None
        turn.handle(g, 1, confirmed=True, patient_id=patient_id)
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
    guesses = cls.guesses  # weak guesses inside a bundle still run, with a verify flag
    ordered = sorted(guesses, key=lambda g: INTENTS[g.intent].rank)
    moved = [g for i, g in enumerate(ordered) if guesses.index(g) != i]
    for seq, g in enumerate(ordered, start=1):
        note = None
        if g in moved and g.intent == "new_case":
            note = "Ran first so the other requests have a case folder to file into."
        elif g in moved and g.intent == "triage":
            note = "Triage runs before orders."
        turn.handle(g, seq, note)
        if turn.thread.pending:  # a request is waiting on an answer: later ones wait too
            for rest_seq, rest in enumerate(ordered[seq:], start=seq + 1):
                turn.leaf(rest, "queued", "Waiting until the request above is answered. Send it again after.", rest_seq)
            break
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


# ---------------------------------------------------------------- documents (PDF, image and text attachments)
DOC_CHARS = 40_000      # all documents together, sent to DeepSeek
DOC_LOOKBACK = 6        # follow-up questions can use documents from this many recent user messages
DOC_SYSTEM = """You are Liaison, the assistant inside HEAL, a hospital's operating system. A clinician attached \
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


def chat(db: Session, thread: LiaisonThread, text: str, attachments: list[dict] | None = None) -> LiaisonMessage:
    text = text.strip()[:2000]
    docs = [{"name": a["name"], "kind": a["kind"], "text": (a.get("text") or "")[:20_000]} for a in (attachments or [])]
    user_msg = LiaisonMessage(thread_id=thread.id, author="user", text=text,
                              data={"attachments": docs} if docs else {})
    db.add(user_msg)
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
    if not _resume(turn, text):
        cls, question = _route(turn, text)
        if question:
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
