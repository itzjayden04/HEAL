"""What Liaison can route a chat message to. One entry per intent.

Each intent names the department that owns it, the agent that runs it and the one tool it uses, so the
autonomy tiers in app/autonomy.py still decide what actually happens. Liaison itself never acts.
"""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Intent:
    key: str
    label: str
    department: str
    agent: str | None
    tool: str | None
    tier: str
    needs_patient: bool
    phrases: tuple[str, ...]
    rank: int = 5  # run order inside one message: lower runs first
    required: tuple[str, ...] = ()
    hint: str = ""
    examples: tuple[str, ...] = field(default=())


INTENTS: dict[str, Intent] = {i.key: i for i in [
    Intent("new_case", "Open a case folder", "reception", "reception_agent", "reception.register", "T1", False,
           ("new patient", "new case", "new pt", "just arrived", "arrived with", "walk-in", "walk in", "walked in",
            "brought in", "register", "open a case", "open a folder", "open case", "new admission", "presenting with",
            "presents with", "came in with"),
           rank=0, required=("full_name", "age", "chief_complaint"),
           hint="A new patient has arrived: register them and open their ED visit."),
    Intent("triage", "Suggest triage level", "ed", "triage_agent", "ed.suggest_triage", "T2", True,
           ("triage", "news score", "early warning", "how urgent", "acuity", "ats level", "triage level"),
           rank=1, hint="Suggest a triage level from the recorded vitals (a nurse confirms)."),
    Intent("imaging", "Suggest imaging", "radiology", "ed_scribe", "imaging.suggest_order", "T2", True,
           ("x-ray", "xray", "x ray", "cxr", "ct", "ct scan", "mri", "ultrasound", "scan", "imaging", "radiograph"),
           rank=2, required=("study",), hint="Suggest an imaging study (a doctor orders it)."),
    Intent("medication", "Suggest a dose", "pharmacy", "pharmacy_agent", "pharmacy.suggest_dose", "T2", True,
           ("dose", "dosing", "dosage", "prescribe", "prescription", "medication", "analgesia", "antibiotic", "mg"),
           rank=2, required=("drug",), hint="Calculate a dose from the formulary (a doctor signs, a pharmacist verifies)."),
    Intent("precision", "Precision prescribing review", "pharmacy", "liaison", "precision.review", "T0", True,
           ("precision", "pharmacogen*", "pgx", "genotype", "gene result", "genes", "genetic", "gene check",
            "patients like", "similar patients", "like this patient", "which drug", "which medicine", "best option",
            "safe for her", "safe for him", "is it safe", "safe to start"),
           rank=3, hint="Genes, risk and similar patients for one patient on one card, with the medicine options (read only)."),
    Intent("beds", "Find a free bed", "ward", "liaison", "beds.free", "T0", False,
           ("bed", "beds", "capacity", "space in", "room in"),
           hint="List free beds, optionally in one ward."),
    Intent("summary", "Summarise a patient", "liaison", "liaison", "patients.lookup", "T0", True,
           ("status", "summary", "summarise", "summarize", "update on", "how is", "how's", "overview", "where is", "what's happening"),
           rank=4, hint="Read back where a patient is and what is waiting."),
    Intent("discharge", "Start discharge", "ward", "liaison", "tasks.create", "T1", True,
           ("discharge", "send home", "going home", "ready to go home"),
           hint="Start the discharge paperwork for the ward."),
    Intent("task", "Hand off a task", "liaison", "liaison", "tasks.create", "T1", False,
           ("remind", "arrange", "call", "book", "transport", "porter", "follow up", "follow-up", "hand off",
            "handoff", "hand over", "todo", "to-do", "task", "admit", "refer", "referral", "transfer", "physio*"),
           hint="Create a task or hand-off for another team: refer to physio, admit to a ward, book transport, call family."),
    Intent("message", "Send a message", "liaison", "liaison", "messages.post", "T1", False,
           ("send a message", "message the", "message to", "broadcast", "announce", "notify", "inform", "let everyone know",
            "tell everyone", "tell the team", "page the", "alert the team"),
           rank=6, hint="Send a staff message to a department, a person, a group or everyone (you confirm it first)."),
    Intent("out_of_scope", "Clinician acts, HEAL plans", "liaison", None, None, "T3", False,
           ("operate", "surgery on", "incision", "intubate", "ventilator", "defibrillat*", "shock him", "shock her",
            "infusion pump", "set the pump", "turn up the", "turn off the", "administer", "inject", "push the",
            "sign the consent", "pronounce", "declare death"),
           rank=-1, hint="Acts on a patient or a machine. HEAL never does the act; the reasoning model works out a plan for the clinician."),
]}

# Roles allowed to open a case folder from chat (T1 writes). T2 suggestions are open to every role because
# a human with the right role still has to sign them.
CAN_OPEN_CASES = {"reception", "ed_nurse", "ed_physician", "ward_nurse", "admin"}

SPLITTERS = (" and then ", " then ", " and also ", " also ", ";", " plus ", ". ", "\n", " & ", " and ")
