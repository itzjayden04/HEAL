"""The whole hospital, as configuration.

Every department, every work type, the agent that serves it and the tools that agent holds for that
team's daily work. `sync()` writes this into the database on every start, so a deploy brings new work
types, agents and tools without reseeding.

Tool kinds (built in app/kit.py, so a new tool is one line here):
    note     T1  drafts a patient document from the record plus the user's own words; a human signs it
    doc      T1  drafts a non-patient document (incident report, work order, cycle record)
    request  T1  sends a job to another team's task list
    suggest  T2  drafts a clinical suggestion that a named human must approve before it counts
    bespoke      hand-written tools in app/tools.py and app/kit.py (worklists, census, bed moves)

Nothing here can control a machine: biomedical, CSSD, dialysis and ICU tools only write paperwork.
"""

from dataclasses import dataclass, field

from sqlalchemy import select

# ---------------------------------------------------------------- departments
# key: (label, group)
DEPARTMENTS: dict[str, tuple[str, str]] = {
    "shared": ("Shared", "Shared"),
    "liaison": ("Chat", "Shared"),
    "admin": ("Administration", "Operations"),
    "reception": ("Registration", "Operations"),
    "ed": ("Emergency", "Clinical"),
    "medicine": ("Internal Medicine", "Clinical"),
    "surgery": ("General Surgery", "Clinical"),
    "orthopaedics": ("Orthopaedics", "Clinical"),
    "obgyn": ("Obstetrics and Gynaecology", "Clinical"),
    "paediatrics": ("Paediatrics", "Clinical"),
    "icu": ("Intensive Care", "Clinical"),
    "anaesthesia": ("Anaesthesia", "Clinical"),
    "ot": ("Operating Theatre", "Clinical"),
    "psychiatry": ("Psychiatry", "Clinical"),
    "opd": ("Outpatient Clinics", "Clinical"),
    "dialysis": ("Dialysis", "Clinical"),
    "ward": ("Wards", "Nursing"),
    "nursing": ("Nursing Office", "Nursing"),
    "radiology": ("Radiology", "Diagnostics"),
    "lab": ("Laboratory", "Diagnostics"),
    "pathology": ("Pathology", "Diagnostics"),
    "blood_bank": ("Blood Bank", "Diagnostics"),
    "pharmacy": ("Pharmacy", "Allied health"),
    "physio": ("Physiotherapy", "Allied health"),
    "occ_therapy": ("Occupational Therapy", "Allied health"),
    "dietetics": ("Dietetics", "Allied health"),
    "social_work": ("Medical Social Work", "Allied health"),
    "bed_management": ("Bed Management", "Operations"),
    "records": ("Medical Records", "Operations"),
    "billing": ("Billing", "Operations"),
    "porter": ("Porters", "Operations"),
    "housekeeping": ("Housekeeping", "Operations"),
    "cssd": ("Sterile Services (CSSD)", "Operations"),
    "infection_control": ("Infection Control", "Operations"),
    "biomed": ("Biomedical Engineering", "Operations"),
    "quality": ("Quality and Patient Safety", "Operations"),
    "ems": ("Ambulance Service", "Operations"),
    "stores": ("Stores and Supplies", "Operations"),
    "food_services": ("Food Services", "Operations"),
}


# ---------------------------------------------------------------- kit tools
@dataclass(frozen=True)
class Kit:
    name: str
    display: str
    dept: str
    description: str
    kind: str  # note | doc | request | suggest
    headings: tuple[str, ...] = ()
    to: tuple[str, str | None] | None = None  # request: (department, role)
    approver: str | None = None  # suggest: who signs
    action: str | None = None  # suggest: approval action, defaults to the tool name

    @property
    def tier(self) -> str:
        return "T2" if self.kind == "suggest" else "T1"


def N(name, display, dept, description, *headings):
    return Kit(name, display, dept, description, "note", tuple(headings))


def D(name, display, dept, description, *headings):
    return Kit(name, display, dept, description, "doc", tuple(headings))


def R(name, display, dept, description, to_dept, to_role=None):
    return Kit(name, display, dept, description, "request", to=(to_dept, to_role))


def S(name, display, dept, description, approver, *headings, action=None):
    return Kit(name, display, dept, description, "suggest", tuple(headings), approver=approver, action=action)


KIT: list[Kit] = [
    # requests any team sends to the support services
    R("porter.request", "Request a porter", "porter", "Move a patient, specimen or equipment. Goes to the porters' job list.", "porter", "porter"),
    R("housekeeping.request", "Request cleaning", "housekeeping", "Ask housekeeping to clean a bed, room or spill.", "housekeeping", "housekeeping"),
    R("biomed.fault_report", "Report equipment fault", "biomed", "Log a faulty device for biomedical engineering. Paperwork only, never touches the device.", "biomed", "biomedical"),
    R("stores.requisition", "Order supplies", "stores", "Request consumables or equipment from stores.", "stores", "stores"),
    R("dietetics.referral", "Refer to dietitian", "dietetics", "Ask a dietitian to review a patient.", "dietetics", "dietitian"),
    R("physio.referral", "Refer to physiotherapy", "physio", "Ask physiotherapy to assess and mobilise a patient.", "physio", "physiotherapist"),
    R("socialwork.referral", "Refer to social work", "social_work", "Ask social work to help with funding, family or placement.", "social_work", "social_worker"),
    R("bed.admission_request", "Request admission", "bed_management", "Tell bed management a patient needs a ward bed.", "bed_management", "bed_manager"),
    D("quality.incident_report", "Incident report", "quality", "Draft an incident report for the quality team. Blame-free, facts only.",
      "What happened", "When and where", "People involved (roles only)", "Immediate action taken", "Harm", "Suggested prevention"),

    # Emergency
    R("ed.consult_request", "Ask a specialist to review", "ed", "Send a referral to a specialty team's Task list.", "medicine", "physician"),

    # Internal medicine
    N("medicine.clerking", "Admission clerking", "medicine", "Write the admission clerking from the record and your dictation.",
      "Presenting complaint", "History of presenting complaint", "Past history", "Drug history and allergies", "Examination", "Impression", "Plan"),
    N("medicine.ward_round", "Ward round note", "medicine", "SOAP note for today's ward round.", "Subjective", "Objective", "Assessment", "Plan"),
    N("medicine.consult_reply", "Consult reply", "medicine", "Reply to a referral from another team.", "Question asked", "Findings", "Opinion", "Recommendations"),
    N("clinical.referral_letter", "Referral letter", "medicine", "Letter to another hospital, clinic or GP.", "Reason for referral", "Summary", "Current medicines", "Question for the receiving team"),
    S("lab.suggest_order", "Suggest lab tests", "lab", "Suggest blood or other lab tests for a doctor to order.", "physician", "Tests", "Reason", action="lab_order"),
    S("bloodbank.suggest_transfusion", "Suggest blood products", "blood_bank", "Suggest a crossmatch or blood product request for a doctor to sign.",
      "ed_physician", "Product and units", "Indication", "Latest haemoglobin or platelets", "Consent", action="blood_request"),

    # Surgery and orthopaedics
    N("surgery.preop_checklist", "Pre-op checklist", "surgery", "Check the patient is ready for theatre.",
      "Consent", "Fasting", "Bloods and group and save", "Imaging", "Anaesthetic review", "Site marking", "Outstanding items"),
    N("surgery.op_note", "Operation note", "surgery", "Structure the operation note from the surgeon's own account.",
      "Procedure", "Surgeons", "Anaesthesia", "Findings", "Steps", "Closure", "Estimated blood loss", "Post-op instructions"),
    N("surgery.consent_summary", "Consent summary", "surgery", "Plain-language summary of what was discussed when consenting.",
      "Procedure", "Why it is needed", "Risks discussed", "Alternatives", "Questions answered"),
    R("surgery.book_theatre", "Book theatre", "ot", "Put a case on the theatre list.", "ot", "ot_nurse"),
    S("surgery.suggest_postop_orders", "Suggest post-op orders", "surgery", "Draft post-operative orders for the surgeon to sign.",
      "surgeon", "Observations", "Analgesia", "Fluids and diet", "Thromboprophylaxis", "Drains and wounds", "Review"),
    N("ortho.fracture_note", "Fracture clinic note", "orthopaedics", "Fracture assessment from the history, exam and imaging.",
      "Mechanism of injury", "Examination", "Neurovascular status", "Imaging", "Classification", "Plan"),
    R("ortho.cast_request", "Request cast or splint", "orthopaedics", "Ask the plaster room to apply a cast or splint.", "orthopaedics", None),

    # O&G
    N("obgyn.antenatal_note", "Antenatal note", "obgyn", "Antenatal visit note.", "Gestation", "Symptoms", "BP and urine", "Fundal height", "Fetal heart", "Plan"),
    N("obgyn.labour_review", "Labour review", "obgyn", "Doctor's labour ward review.", "Progress", "CTG", "Maternal observations", "Plan"),
    N("obgyn.delivery_note", "Delivery note", "obgyn", "Record the delivery.", "Mode of delivery", "Time and sex of baby", "Apgar", "Blood loss", "Perineum", "Third stage"),
    S("obgyn.suggest_management", "Suggest management plan", "obgyn", "Draft a management plan for the obstetrician to confirm.",
      "obstetrician", "Situation", "Options", "Recommended plan", "Monitoring"),
    N("midwife.partogram_entry", "Partogram entry", "obgyn", "Write up the latest labour observations.",
      "Time", "Cervical dilatation", "Contractions", "Fetal heart", "Maternal observations", "Liquor"),
    N("midwife.postnatal_check", "Postnatal check", "obgyn", "Mother and baby postnatal check.", "Mother", "Baby", "Feeding", "Concerns", "Plan"),
    R("midwife.call_doctor", "Call the obstetrician", "obgyn", "Ask the obstetrician on call to review now.", "obgyn", "obstetrician"),

    # Paediatrics
    N("paeds.clerking", "Paediatric clerking", "paediatrics", "Child admission clerking.",
      "Presenting complaint", "History", "Birth history", "Immunisations", "Growth and development", "Examination", "Impression", "Plan"),
    N("paeds.parent_letter", "Letter for parents", "paediatrics", "Explain the child's condition and care to parents in plain words.",
      "What we found", "What we are doing", "What to watch for at home", "When to come back"),

    # ICU and anaesthesia
    N("icu.daily_review", "ICU daily review", "icu", "Systems-based ICU review.",
      "Airway and ventilation", "Circulation", "Renal and fluids", "Neurology and sedation", "Infection", "Lines and tubes", "Plan"),
    N("icu.family_update", "Family update", "icu", "Record of what the family was told.", "Who was present", "What was explained", "Questions", "Next update"),
    N("icu.stepdown_handover", "Step-down handover", "icu", "Handover from ICU to the ward.", "ICU course", "Current state", "Ongoing treatment", "What to watch", "Escalation plan"),
    N("icu.bundle_check", "Line and tube bundle check", "icu", "Daily check of lines, catheters and tubes against care bundles.",
      "Central line (day, site, needed?)", "Urinary catheter (day, needed?)", "Ventilator bundle", "Pressure areas", "Actions"),
    R("icu.call_intensivist", "Call the intensivist", "icu", "Ask the ICU doctor to review now.", "icu", "intensivist"),
    N("anaesthesia.preop_assessment", "Pre-anaesthetic assessment", "anaesthesia", "Pre-op anaesthetic assessment.",
      "Procedure", "ASA grade (as stated)", "Airway", "Comorbidities", "Medicines and allergies", "Fasting", "Concerns"),
    S("anaesthesia.suggest_plan", "Suggest anaesthetic plan", "anaesthesia", "Draft an anaesthetic plan for the anaesthetist to confirm.",
      "anaesthetist", "Technique", "Airway plan", "Analgesia", "Post-op destination", "Risks to discuss"),
    N("anaesthesia.pain_round", "Pain round note", "anaesthesia", "Acute pain service review.", "Pain scores", "Current analgesia", "Side effects", "Plan"),

    # Theatre nursing
    N("ot.safety_checklist", "Surgical safety checklist", "ot", "WHO surgical safety checklist for this case.", "Sign in", "Time out", "Sign out"),
    N("ot.recovery_handover", "Recovery handover", "ot", "Handover from theatre to recovery.", "Procedure", "Anaesthesia", "Intra-op events", "Drains and lines", "Analgesia given", "Instructions"),
    R("ot.instrument_request", "Request instrument set", "cssd", "Ask CSSD for a sterile set.", "cssd", "cssd"),

    # Psychiatry
    N("psych.mental_state", "Mental state examination", "psychiatry", "Structure the MSE from your observations.",
      "Appearance and behaviour", "Speech", "Mood and affect", "Thought form and content", "Perception", "Cognition", "Insight and judgement"),
    S("psych.risk_assessment", "Suggest risk rating", "psychiatry", "Draft a risk formulation for the psychiatrist to confirm.",
      "psychiatrist", "Risk to self", "Risk to others", "Protective factors", "Suggested level", "Management"),

    # Outpatients
    N("opd.clinic_note", "Clinic note", "opd", "Outpatient clinic note.", "Reason for visit", "Progress since last visit", "Examination", "Results reviewed", "Plan", "Follow-up"),
    N("opd.medical_certificate", "Medical certificate", "opd", "Draft a medical certificate (MC) for the doctor to sign.", "Patient", "Fit for work from", "Days of leave", "Remarks"),
    R("opd.book_followup", "Book follow-up", "reception", "Ask registration to book the next appointment.", "reception", "reception"),

    # Dialysis
    N("dialysis.session_note", "Dialysis session note", "dialysis", "Record of a dialysis session. Never controls the machine.",
      "Pre-weight and post-weight", "Fluid removed", "Access", "Blood pressure trend", "Complications", "Next session"),
    R("dialysis.book_session", "Book dialysis slot", "dialysis", "Put a patient on the dialysis schedule.", "dialysis", "dialysis_nurse"),
    R("dialysis.call_nephrology", "Ask the renal team", "dialysis", "Ask the renal physician to review.", "medicine", "physician"),

    # Ward nursing
    N("ward.fall_risk", "Falls risk assessment", "ward", "Falls risk assessment from the record and your observations.",
      "History of falls", "Mobility", "Medicines that raise risk", "Cognition", "Risk level (as assessed by nurse)", "Precautions"),
    N("ward.pressure_check", "Pressure area check", "ward", "Skin and pressure area check.", "Areas checked", "Findings", "Repositioning", "Plan"),
    D("nursing.staffing_note", "Staffing note", "nursing", "Shift staffing and acuity note for the nursing office.",
      "Shift", "Staff on duty", "Acuity", "Gaps", "Actions"),

    # Radiology
    N("radiography.safety_screen", "Imaging safety screen", "radiology", "Pre-scan safety checks.",
      "Pregnancy status", "Implants and devices", "Contrast allergy", "Kidney function", "Cleared to scan?"),
    R("radiography.images_ready", "Images ready to report", "radiology", "Tell the radiologist a study is ready to read.", "radiology", "radiologist"),
    R("radiology.critical_alert", "Critical finding alert", "radiology", "Phone-and-log a critical finding to the treating team.", "ed", "ed_physician"),

    # Lab, pathology, blood bank
    N("lab.result_entry", "Result report", "lab", "Format a lab result for release.", "Test", "Result", "Reference range", "Flag", "Comment"),
    R("lab.critical_call", "Critical value call", "lab", "Alert the treating team to a critical lab value.", "ed", "ed_physician"),
    R("lab.recollect", "Request re-collection", "lab", "Specimen rejected: ask the ward to collect again.", "ward", "ward_nurse"),
    S("pathology.histo_report", "Draft histopathology report", "pathology", "Structure the pathologist's observations into a report for signing.",
      "pathologist", "Specimen", "Macroscopy", "Microscopy", "Diagnosis"),
    N("pathology.result_comment", "Result comment", "pathology", "Interpretive comment on a result.", "Result", "Interpretation", "Suggested next step"),
    N("bloodbank.issue_record", "Blood issue record", "blood_bank", "Record of blood products issued.", "Product", "Unit numbers", "Group check", "Issued to", "Time"),
    R("bloodbank.reaction_report", "Transfusion reaction", "blood_bank", "Report a suspected transfusion reaction to the doctor.", "ward", "physician"),

    # Pharmacy
    N("pharmacy.med_reconciliation", "Medicine reconciliation", "pharmacy", "Compare home medicines with what is charted.",
      "Home medicines", "Charted now", "Differences", "Questions for the doctor"),
    N("pharmacy.counselling", "Discharge counselling", "pharmacy", "Plain-language medicine counselling for the patient.",
      "Your medicines", "How to take them", "Side effects to watch", "When to get help"),

    # Allied health
    N("physio.assessment", "Physiotherapy assessment", "physio", "Initial physio assessment.", "Referral reason", "Subjective", "Objective", "Problems", "Goals", "Plan"),
    N("physio.mobility_plan", "Mobility plan", "physio", "Mobility and exercise plan for nurses and family.", "Current mobility", "Aids", "Exercises", "Precautions"),
    N("occtherapy.adl_assessment", "Daily living assessment", "occ_therapy", "Activities of daily living assessment.",
      "Washing and dressing", "Toileting", "Kitchen", "Home set-up", "Recommendations"),
    R("occtherapy.equipment_request", "Request home equipment", "occ_therapy", "Order aids for home before discharge.", "stores", "stores"),
    N("dietetics.nutrition_screen", "Nutrition screen", "dietetics", "Nutrition screening and assessment.",
      "Weight and change", "Intake", "Swallow", "Risk (as assessed)", "Plan"),
    N("dietetics.diet_plan", "Diet plan", "dietetics", "Therapeutic diet plan.", "Diet type", "Texture", "Supplements", "Monitoring"),
    R("dietetics.diet_order", "Send diet order", "food_services", "Send the diet to the kitchen.", "food_services", "food_services"),
    N("socialwork.assessment", "Social assessment", "social_work", "Psychosocial assessment.", "Home situation", "Support network", "Finances", "Concerns", "Plan"),
    N("socialwork.aid_letter", "Financial aid letter", "social_work", "Letter supporting an application for financial aid.", "Patient", "Condition", "Need", "Request"),

    # Operations
    R("beds.transfer_request", "Request bed transfer", "bed_management", "Move a patient between wards. Sends a porter job.", "porter", "porter"),
    S("records.suggest_codes", "Suggest diagnosis codes", "records", "Suggest ICD-10 codes from the visit's documents for a coder to confirm.",
      "records_coder", "Principal diagnosis", "Secondary diagnoses", "Procedures", "Evidence in the notes"),
    D("records.release_log", "Release of information", "records", "Log a request for a copy of records.", "Requester", "Records asked for", "Consent seen", "Released on"),
    N("billing.estimate", "Cost estimate", "billing", "List the services on this visit for a cost estimate. Prices come from the tariff, not the agent.",
      "Room and bed days", "Procedures and imaging", "Medicines", "Notes"),
    N("billing.guarantee_letter", "Guarantee letter request", "billing", "Request a guarantee letter from the insurer or employer.",
      "Patient", "Admission", "Diagnosis (as documented)", "Estimated stay", "Request"),
    D("cssd.cycle_record", "Sterilisation cycle record", "cssd", "Record a sterilisation load. Paperwork only, never runs the steriliser.",
      "Load number", "Steriliser", "Cycle", "Indicator results", "Released by"),
    R("cssd.set_ready", "Set ready for collection", "cssd", "Tell theatre a sterile set is ready.", "ot", "ot_nurse"),
    R("infection.isolation_alert", "Isolation alert", "infection_control", "Tell the ward a patient needs isolation precautions.", "ward", "ward_nurse"),
    D("infection.outbreak_note", "Outbreak note", "infection_control", "Outbreak or cluster investigation note.",
      "Organism or syndrome", "Cases", "Wards", "Measures", "Next review"),
    D("infection.hand_hygiene_audit", "Hand hygiene audit", "infection_control", "Write up a hand hygiene audit.", "Ward", "Moments observed", "Compliance", "Feedback given"),
    D("biomed.work_order", "Work order", "biomed", "Maintenance work order. Paperwork only, never touches the device.",
      "Device and asset number", "Fault", "Action taken", "Parts", "Back in service"),
    D("biomed.ppm_plan", "Preventive maintenance plan", "biomed", "Planned preventive maintenance schedule.", "Devices due", "Dates", "Who", "Notes"),
    D("quality.rca", "Root cause analysis", "quality", "Draft a root cause analysis from the incident facts.",
      "Summary", "Timeline", "Contributing factors", "Root causes (5 whys)", "Actions", "Owner and due date"),
    R("ems.prealert", "Ambulance pre-alert", "ems", "Warn the ED that an ambulance is on its way.", "ed", "ed_nurse"),
    D("ems.call_log", "Ambulance call log", "ems", "Log an ambulance call.", "Caller", "Location", "Complaint", "Unit sent", "Times"),
    D("ems.transfer_request", "Inter-hospital transfer", "ems", "Request a transfer to another hospital.",
      "Patient", "Reason", "Receiving hospital and doctor", "Escort needed", "Time"),
    D("stores.purchase_request", "Purchase request", "stores", "Draft a purchase request.", "Item", "Quantity", "Reason", "Budget code"),
]

KIT_BY_NAME = {k.name: k for k in KIT}

# ---------------------------------------------------------------- hand-written tools (rows for the tools table)
# name, display, department, description, tier, approver_role
BESPOKE = [
    ("patients.lookup", "Patient lookup", "shared", "Find a patient and read their record.", "T0", None),
    ("beds.free", "Free beds", "shared", "List free beds, optionally by ward.", "T0", None),
    ("tasks.create", "Create task", "shared", "Create a paperwork or workflow task with dependencies.", "T1", None),
    ("tasks.worklist", "My team's worklist", "shared", "Open jobs sent to your team, oldest first.", "T0", None),
    ("notes.my_drafts", "My unsigned drafts", "shared", "Documents your agent drafted that still need your signature.", "T0", None),
    ("census.patients", "Patient census", "shared", "Patients currently in a department or ward.", "T0", None),
    ("precision.review", "Precision prescribing review", "pharmacy", "Genes, risk and similar patients for one patient on one card. Read only; the prescriber decides.", "T0", None),
    ("reception.register", "Register patient", "reception", "Draft and save a registration from a form or referral.", "T1", None),
    ("reception.queue", "Arrival queue", "reception", "Place a patient into the ED waiting queue.", "T1", None),
    ("ed.triage_note", "Triage note", "ed", "Draft the triage note from vitals.", "T1", None),
    ("ed.suggest_triage", "Suggest triage level", "ed", "Suggest a triage level from vitals using a fixed score.", "T2", "ed_nurse"),
    ("ed.scribe", "Clinical scribe", "ed", "Draft HPI and assessment notes.", "T1", None),
    ("imaging.suggest_order", "Suggest imaging", "radiology", "Suggest an imaging study for a doctor to order.", "T2", "ed_physician"),
    ("radiology.worklist", "Reporting worklist", "radiology", "Approved scans still waiting for a report.", "T0", None),
    ("radiology.draft_report", "Draft report", "radiology", "Draft a structured imaging report for sign-off.", "T2", "radiologist"),
    ("pharmacy.suggest_dose", "Suggest dose", "pharmacy", "Deterministic dose from the formulary, with an AI-written rationale.", "T2", "ed_physician"),
    ("pharmacy.verify_queue", "Verification queue", "pharmacy", "Read orders waiting for pharmacist verification.", "T0", None),
    ("pharmacy.safety_check", "Allergy and kidney check", "pharmacy", "Check a drug against the patient's allergies and kidney function.", "T0", None),
    ("lab.worklist", "Lab worklist", "lab", "Lab tests a doctor has ordered.", "T0", None),
    ("bloodbank.worklist", "Crossmatch worklist", "blood_bank", "Blood product requests a doctor has signed.", "T0", None),
    ("ward.handover", "Handover note", "ward", "Draft an SBAR handover note.", "T1", None),
    ("ward.suggest_bed", "Suggest bed", "ward", "Suggest a bed assignment for an admitted patient.", "T2", "ward_nurse"),
    ("ward.med_round", "Medicine round list", "ward", "Signed medicine orders for patients on the wards.", "T0", None),
    ("discharge.summary", "Discharge summary", "ward", "Draft the discharge summary.", "T1", None),
    ("beds.census", "Bed census", "bed_management", "Beds by ward and status, and who is waiting for one.", "T0", None),
    ("housekeeping.cleaning_queue", "Cleaning queue", "housekeeping", "Beds waiting to be cleaned.", "T0", None),
    ("housekeeping.mark_clean", "Mark bed clean", "housekeeping", "Mark a bed clean and ready. Logged.", "T1", None),
    ("infection.isolation_watch", "Isolation watch", "infection_control", "Patients whose complaint suggests infection and who are not in isolation.", "T0", None),
    ("records.incomplete", "Incomplete records", "records", "Visits with unsigned documents or no signed discharge summary.", "T0", None),
    ("quality.overdue", "Overdue jobs", "quality", "Jobs open longer than the agreed time, by team.", "T0", None),
    ("nursing.acuity", "Ward acuity", "nursing", "Patients per ward with early warning scores.", "T0", None),
    ("liaison.route", "Route hand-off", "liaison", "Send a hand-off between departments and track dependencies.", "T1", None),
]


def tool_rows() -> list[tuple]:
    rows = list(BESPOKE)
    rows += [(k.name, k.display, k.dept, k.description, k.tier, k.approver) for k in KIT]
    return rows


# ---------------------------------------------------------------- work types
SHARED = ["patients.lookup", "tasks.worklist", "notes.my_drafts"]
KNOWLEDGE_NAV = ("knowledge", "Knowledge", "library")  # the shared reference library, on every role's navigation
ACTIVITY_NAV = ("requests", "Activity", "timeline")  # what you asked Chat to do, organised and live
SHARED_NAV = [("approvals", "Approvals", "check-circle"), ("tasks", "Task list", "checklist"),
              ("beds", "Bed board", "bed"), ("activity", "Log", "history")]


PATIENTS_NAV = ("patients", "Patient profile", "id-card")  # one place for everything about a patient
APPOINTMENTS_NAV = ("appointments", "Appointments", "calendar")  # doctors and the front desk
AGENT_NAV = ("agent", "My agent", "smart_toy")
# Work types that never handle patients: no Patient profile in their navigation (and no patient details).
NO_PATIENTS = {"housekeeping", "cssd", "biomedical", "stores", "quality"}
_COMMON = {"approvals", "tasks", "beds", "activity", "requests", "knowledge", "patients", "agent"}


def role_nav(r: "Role") -> list[dict]:
    """The navigation every work type gets, in the order the user set (2026-12-13). Overview and Notifications
    come first in the web app; then the role's own screens, then the shared pages in a fixed order:
    Approvals, Task list, Bed board, Patient profile, My agent, Activity, Knowledge, Log."""
    by_id = {i: (i, label, icon) for i, label, icon in SHARED_NAV}
    by_id.update({"patients": PATIENTS_NAV, "agent": AGENT_NAV, "requests": ACTIVITY_NAV, "knowledge": KNOWLEDGE_NAV})
    own = [n for n in (r.nav or []) if n["id"] not in _COMMON]
    if r.role == "admin":
        mine = {n["id"]: (n["id"], n["label"], n["icon"]) for n in own}
        order = [mine["front-desk"], APPOINTMENTS_NAV, by_id["approvals"], by_id["tasks"], by_id["beds"], by_id["patients"], mine["staff"],
                 by_id["agent"], by_id["requests"], by_id["knowledge"], mine["governance"], by_id["activity"], mine["audit"]]
        return nav(*order)
    if r.group == "Doctors" or r.role == "reception":
        own += nav(APPOINTMENTS_NAV)
    shared = ["approvals", "tasks", "beds", "patients", "agent", "requests", "knowledge", "activity"]
    if r.role in NO_PATIENTS:
        shared.remove("patients")
    return [*own, *nav(*(by_id[i] for i in shared))]


def nav(*items):
    return [{"id": i, "label": label, "icon": icon} for i, label, icon in items]


@dataclass
class Role:
    role: str
    label: str
    dept: str
    group: str  # Doctors / Nursing / Diagnostics / Pharmacy and allied health / Operations / Administration
    icon: str
    color: str
    summary: str
    agent: tuple[str, str, str]  # name, display, description
    tools: list[str]
    extra_agents: list[str] = field(default_factory=list)
    nav: list | None = None  # bespoke screens; None gives the generic workspace
    home_panels: list[str] | None = None


ROLES: list[Role] = [
    # ---- operations front door
    Role("reception", "Reception", "reception", "Operations", "badge", "sky",
         "Register arrivals, book follow-ups and keep the waiting room moving.",
         ("reception_agent", "Registration Agent", "Drafts registrations and manages the arrival queue."),
         ["reception.register", "reception.queue", "tasks.create", "beds.free"],
         nav=nav(("front-desk", "Front desk", "clipboard"), ("arrivals", "Arrivals", "users"), *SHARED_NAV[1:]),
         home_panels=["register_patient", "arrivals", "bed_summary"]),

    # ---- emergency
    Role("ed_nurse", "ED Nurse", "ed", "Nursing", "ecg_heart", "orange",
         "Triage arrivals, record vitals, hand over and call for help.",
         ("triage_agent", "Triage Agent", "Drafts triage notes, suggests a triage level and books porters."),
         ["ed.triage_note", "ed.suggest_triage", "ward.handover", "porter.request", "quality.incident_report"],
         nav=nav(("triage", "Triage queue", "activity"), ("ed-board", "ED board", "layout-grid"), *SHARED_NAV),
         home_panels=["triage_queue", "ed_board", "approvals"]),
    Role("ed_physician", "ED Physician", "ed", "Doctors", "stethoscope", "rose",
         "See patients, order tests and scans, refer and admit.",
         ("ed_scribe", "ED Scribe Agent", "Drafts clinical notes, suggests scans and tests, and sends referrals."),
         ["ed.scribe", "imaging.suggest_order", "lab.suggest_order", "ed.consult_request", "bed.admission_request",
          "bloodbank.suggest_transfusion", "clinical.referral_letter"],
         extra_agents=["pharmacy_agent"],
         nav=nav(("my-patients", "My patients", "stethoscope"), ("ed-board", "ED board", "layout-grid"), *SHARED_NAV),
         home_panels=["my_patients", "approvals", "ed_board"]),

    # ---- doctors by specialty
    Role("physician", "Physician (Medicine)", "medicine", "Doctors", "cardiology", "rose",
         "Clerk admissions, run ward rounds, answer consults.",
         ("medicine_agent", "Medicine Agent", "Writes clerkings, ward round notes and consult replies; suggests tests, scans and doses."),
         ["medicine.clerking", "medicine.ward_round", "medicine.consult_reply", "clinical.referral_letter", "lab.suggest_order",
          "imaging.suggest_order", "pharmacy.suggest_dose", "bloodbank.suggest_transfusion", "discharge.summary", "census.patients"]),
    Role("surgeon", "Surgeon", "surgery", "Doctors", "content_cut", "amber",
         "Prepare cases, book theatre, write operation notes and post-op orders.",
         ("surgery_agent", "Surgery Agent", "Runs pre-op checks, books theatre, structures op notes and drafts post-op orders."),
         ["surgery.preop_checklist", "surgery.consent_summary", "surgery.book_theatre", "surgery.op_note", "surgery.suggest_postop_orders",
          "imaging.suggest_order", "lab.suggest_order", "bloodbank.suggest_transfusion", "pharmacy.suggest_dose", "discharge.summary"]),
    Role("orthopaedic", "Orthopaedic Surgeon", "orthopaedics", "Doctors", "orthopedics", "amber",
         "Fracture clinic, casts, theatre and rehab referrals.",
         ("ortho_agent", "Orthopaedic Agent", "Writes fracture notes, requests casts, books theatre and refers to physio."),
         ["ortho.fracture_note", "ortho.cast_request", "surgery.preop_checklist", "surgery.book_theatre", "surgery.op_note",
          "physio.referral", "imaging.suggest_order", "pharmacy.suggest_dose"]),
    Role("obstetrician", "Obstetrician", "obgyn", "Doctors", "pregnant_woman", "pink",
         "Antenatal care, labour ward reviews and deliveries.",
         ("obgyn_agent", "O&G Agent", "Writes antenatal and labour notes and drafts management plans for sign-off."),
         ["obgyn.antenatal_note", "obgyn.labour_review", "obgyn.delivery_note", "obgyn.suggest_management", "imaging.suggest_order",
          "lab.suggest_order", "bloodbank.suggest_transfusion", "pharmacy.suggest_dose"]),
    Role("paediatrician", "Paediatrician", "paediatrics", "Doctors", "child_care", "sky",
         "Child admissions, weight-based doses and letters for parents.",
         ("paeds_agent", "Paediatric Agent", "Writes child clerkings and parent letters; suggests weight-based doses."),
         ["paeds.clerking", "paeds.parent_letter", "pharmacy.suggest_dose", "lab.suggest_order", "imaging.suggest_order",
          "discharge.summary"]),
    Role("intensivist", "Intensivist", "icu", "Doctors", "monitor_heart", "red",
         "ICU reviews, family updates and step-down to the ward.",
         ("icu_agent", "ICU Agent", "Writes systems reviews, family updates and step-down handovers. Never touches a ventilator or pump."),
         ["icu.daily_review", "icu.family_update", "icu.stepdown_handover", "pharmacy.suggest_dose", "lab.suggest_order",
          "imaging.suggest_order", "bloodbank.suggest_transfusion", "bed.admission_request"]),
    Role("anaesthetist", "Anaesthetist", "anaesthesia", "Doctors", "airwave", "indigo",
         "Pre-op assessments, anaesthetic plans and pain rounds.",
         ("anaesthesia_agent", "Anaesthesia Agent", "Writes pre-op assessments and pain notes; drafts anaesthetic plans for sign-off."),
         ["anaesthesia.preop_assessment", "anaesthesia.suggest_plan", "anaesthesia.pain_round", "pharmacy.suggest_dose",
          "bloodbank.suggest_transfusion"]),
    Role("psychiatrist", "Psychiatrist", "psychiatry", "Doctors", "psychology", "violet",
         "Mental state examinations, risk formulations and follow-up letters.",
         ("psych_agent", "Psychiatry Agent", "Structures mental state exams and drafts risk formulations for sign-off."),
         ["psych.mental_state", "psych.risk_assessment", "clinical.referral_letter", "pharmacy.suggest_dose", "socialwork.referral"]),
    Role("clinic_doctor", "Clinic Doctor (Outpatients)", "opd", "Doctors", "medical_services", "teal",
         "Clinic notes, medical certificates, follow-ups and referrals.",
         ("clinic_agent", "Clinic Agent", "Writes clinic notes and MCs, books follow-ups and drafts referral letters."),
         ["opd.clinic_note", "opd.medical_certificate", "opd.book_followup", "clinical.referral_letter", "lab.suggest_order",
          "imaging.suggest_order", "pharmacy.suggest_dose"]),

    # ---- nursing
    Role("ward_nurse", "Ward Nurse", "ward", "Nursing", "bed", "teal",
         "Run the ward: medicine rounds, handovers, beds and discharges.",
         ("ward_agent", "Ward Agent", "Drafts handovers, risk checks and discharge summaries; suggests beds; calls porters and cleaners."),
         ["beds.free", "ward.med_round", "ward.handover", "ward.fall_risk", "ward.pressure_check", "ward.suggest_bed",
          "discharge.summary", "porter.request", "housekeeping.request", "dietetics.referral", "physio.referral",
          "biomed.fault_report", "quality.incident_report", "tasks.create"],
         nav=nav(("ward", "My ward", "bed-double"), ("handover", "Handover", "repeat"), ("discharges", "Discharges", "log-out"), *SHARED_NAV),
         home_panels=["ward_beds", "tasks", "approvals"]),
    Role("icu_nurse", "ICU Nurse", "icu", "Nursing", "vital_signs", "red",
         "Bundle checks, handovers and escalation in ICU.",
         ("icu_nursing_agent", "ICU Nursing Agent", "Runs bundle checks, drafts handovers and escalates to the intensivist."),
         ["icu.bundle_check", "ward.handover", "ward.pressure_check", "icu.call_intensivist", "biomed.fault_report",
          "quality.incident_report", "porter.request"]),
    Role("midwife", "Midwife", "obgyn", "Nursing", "baby_changing_station", "pink",
         "Labour care, partograms, deliveries and postnatal checks.",
         ("midwife_agent", "Midwifery Agent", "Writes partogram entries, delivery and postnatal notes; calls the obstetrician."),
         ["midwife.partogram_entry", "obgyn.delivery_note", "midwife.postnatal_check", "midwife.call_doctor", "ward.handover"]),
    Role("ot_nurse", "Theatre Nurse", "ot", "Nursing", "masks", "amber",
         "Theatre list, safety checklist, instrument sets and recovery.",
         ("theatre_agent", "Theatre Agent", "Runs the theatre list, safety checklist, instrument requests and recovery handover."),
         ["ot.safety_checklist", "ot.recovery_handover", "ot.instrument_request", "porter.request", "biomed.fault_report"]),
    Role("dialysis_nurse", "Dialysis Nurse", "dialysis", "Nursing", "water_drop", "sky",
         "Dialysis sessions, scheduling and renal escalation.",
         ("dialysis_agent", "Dialysis Agent", "Writes session notes, books slots and escalates to the renal team. Never runs the machine."),
         ["dialysis.session_note", "dialysis.book_session", "dialysis.call_nephrology", "biomed.fault_report"]),
    Role("nurse_manager", "Nurse Manager", "nursing", "Nursing", "supervisor_account", "teal",
         "Staffing, acuity and incidents across the wards.",
         ("nursing_office_agent", "Nursing Office Agent", "Tracks ward acuity, writes staffing notes and incident reports."),
         ["nursing.acuity", "nursing.staffing_note", "beds.census", "quality.incident_report", "quality.overdue"]),

    # ---- diagnostics
    Role("radiologist", "Radiologist", "radiology", "Diagnostics", "radiology", "violet",
         "Read studies, sign reports and call critical findings.",
         ("radiology_agent", "Radiology Agent", "Keeps the worklist, drafts reports for sign-off and logs critical calls."),
         ["radiology.worklist", "radiology.draft_report", "radiology.critical_alert"],
         nav=nav(("worklist", "Worklist", "scan"), ("reports", "Reports", "file-text"), *SHARED_NAV[:2], SHARED_NAV[3]),
         home_panels=["imaging_worklist", "approvals"]),
    Role("radiographer", "Radiographer", "radiology", "Diagnostics", "settings_overscan", "violet",
         "Safety screens, scanning and handing studies to the radiologist.",
         ("radiography_agent", "Radiography Agent", "Runs safety screens, books porters and tells the radiologist when images are ready."),
         ["radiology.worklist", "radiography.safety_screen", "radiography.images_ready", "porter.request", "biomed.fault_report"]),
    Role("lab_tech", "Lab Scientist", "lab", "Diagnostics", "science", "indigo",
         "Specimen worklist, result release and critical value calls.",
         ("lab_agent", "Lab Agent", "Keeps the worklist, formats results and logs critical calls and re-collections."),
         ["lab.worklist", "lab.result_entry", "lab.critical_call", "lab.recollect", "biomed.fault_report"]),
    Role("pathologist", "Pathologist", "pathology", "Diagnostics", "biotech", "indigo",
         "Histopathology reports and interpretive comments.",
         ("pathology_agent", "Pathology Agent", "Structures histopathology reports for signing and drafts result comments."),
         ["lab.worklist", "pathology.histo_report", "pathology.result_comment", "lab.critical_call"]),
    Role("blood_bank", "Blood Bank Scientist", "blood_bank", "Diagnostics", "bloodtype", "red",
         "Crossmatch requests, issuing blood and transfusion reactions.",
         ("bloodbank_agent", "Blood Bank Agent", "Keeps the crossmatch worklist and records what was issued."),
         ["bloodbank.worklist", "bloodbank.issue_record", "bloodbank.reaction_report", "porter.request"]),

    # ---- pharmacy and allied health
    Role("pharmacist", "Pharmacist", "pharmacy", "Pharmacy and allied health", "medication", "emerald",
         "Verify orders, reconcile medicines and counsel patients.",
         ("pharmacy_agent", "Pharmacy Agent", "Calculates doses from the formulary, checks allergies and kidneys, reconciles and counsels."),
         ["pharmacy.verify_queue", "pharmacy.safety_check", "pharmacy.suggest_dose", "pharmacy.med_reconciliation", "pharmacy.counselling"],
         nav=nav(("verify", "Verification", "pill"), ("formulary", "Formulary", "book-open"), *SHARED_NAV[:2], SHARED_NAV[3]),
         home_panels=["verification_queue", "formulary", "approvals"]),
    Role("physiotherapist", "Physiotherapist", "physio", "Pharmacy and allied health", "directions_walk", "emerald",
         "Assess, mobilise and plan rehab.",
         ("physio_agent", "Physio Agent", "Writes assessments and mobility plans, orders aids."),
         ["physio.assessment", "physio.mobility_plan", "occtherapy.equipment_request", "census.patients"]),
    Role("occupational_therapist", "Occupational Therapist", "occ_therapy", "Pharmacy and allied health", "accessibility_new", "emerald",
         "Daily living assessments and home equipment.",
         ("ot_therapy_agent", "Occupational Therapy Agent", "Writes daily living assessments and orders home equipment."),
         ["occtherapy.adl_assessment", "occtherapy.equipment_request", "socialwork.referral"]),
    Role("dietitian", "Dietitian", "dietetics", "Pharmacy and allied health", "restaurant", "emerald",
         "Nutrition screens, diet plans and diet orders.",
         ("dietetics_agent", "Dietetics Agent", "Writes nutrition screens and diet plans, sends diet orders to the kitchen."),
         ["dietetics.nutrition_screen", "dietetics.diet_plan", "dietetics.diet_order", "census.patients"]),
    Role("social_worker", "Medical Social Worker", "social_work", "Pharmacy and allied health", "diversity_3", "emerald",
         "Social assessments, financial aid and discharge placement.",
         ("socialwork_agent", "Social Work Agent", "Writes social assessments and aid letters, asks bed management about placement."),
         ["socialwork.assessment", "socialwork.aid_letter", "bed.admission_request"]),

    # ---- operations
    Role("bed_manager", "Bed Manager", "bed_management", "Operations", "hotel", "teal",
         "Who needs a bed, which beds are free, and moving patients.",
         ("bed_agent", "Bed Management Agent", "Watches the bed census, suggests beds, requests transfers and cleaning."),
         ["beds.census", "beds.free", "ward.suggest_bed", "beds.transfer_request", "housekeeping.request", "census.patients"]),
    Role("records_coder", "Medical Records and Coding", "records", "Operations", "folder_open", "slate",
         "Complete records, code diagnoses and release copies.",
         ("records_agent", "Records Agent", "Finds incomplete records, suggests ICD-10 codes for a coder to confirm, logs releases."),
         ["records.incomplete", "records.suggest_codes", "records.release_log"]),
    Role("billing", "Billing Officer", "billing", "Operations", "receipt_long", "slate",
         "Estimates and guarantee letters.",
         ("billing_agent", "Billing Agent", "Lists billable services and drafts guarantee letter requests. Never invents prices."),
         ["billing.estimate", "billing.guarantee_letter", "census.patients"]),
    Role("porter", "Porter", "porter", "Operations", "transfer_within_a_station", "slate",
         "Moving patients, specimens and equipment.",
         ("porter_agent", "Porter Agent", "Keeps the porter job list in order."),
         ["porter.request"]),
    Role("housekeeping", "Housekeeping", "housekeeping", "Operations", "cleaning_services", "slate",
         "Clean beds and rooms so patients can move in.",
         ("housekeeping_agent", "Housekeeping Agent", "Shows beds waiting for cleaning and marks them ready."),
         ["housekeeping.cleaning_queue", "housekeeping.mark_clean", "stores.requisition"]),
    Role("cssd", "Sterile Services (CSSD)", "cssd", "Operations", "sanitizer", "slate",
         "Instrument sets and sterilisation records.",
         ("cssd_agent", "CSSD Agent", "Keeps set requests in order, records cycles and tells theatre when sets are ready. Never runs a steriliser."),
         ["cssd.cycle_record", "cssd.set_ready", "biomed.fault_report"]),
    Role("infection_control", "Infection Control Nurse", "infection_control", "Operations", "coronavirus", "red",
         "Isolation, outbreaks and hand hygiene.",
         ("infection_agent", "Infection Control Agent", "Spots patients who need isolation, alerts wards and writes outbreak and audit notes."),
         ["infection.isolation_watch", "infection.isolation_alert", "infection.outbreak_note", "infection.hand_hygiene_audit", "census.patients"]),
    Role("biomedical", "Biomedical Engineer", "biomed", "Operations", "build", "slate",
         "Equipment faults and preventive maintenance. Paperwork only.",
         ("biomed_agent", "Biomedical Agent", "Writes work orders and maintenance plans. It never connects to or controls any device."),
         ["biomed.work_order", "biomed.ppm_plan", "stores.requisition"]),
    Role("quality", "Quality and Patient Safety", "quality", "Operations", "verified", "slate",
         "Incidents, root cause analyses and overdue jobs.",
         ("quality_agent", "Quality Agent", "Drafts incident reports and root cause analyses; shows jobs running late."),
         ["quality.overdue", "quality.incident_report", "quality.rca"]),
    Role("ems_dispatcher", "Ambulance Dispatcher", "ems", "Operations", "ambulance", "orange",
         "Ambulance calls, pre-alerts and transfers.",
         ("ems_agent", "Ambulance Agent", "Logs calls, pre-alerts the ED and drafts transfer requests."),
         ["ems.call_log", "ems.prealert", "ems.transfer_request", "beds.free"]),
    Role("stores", "Stores and Supplies", "stores", "Operations", "inventory_2", "slate",
         "Requisitions and purchase requests.",
         ("stores_agent", "Stores Agent", "Keeps requisitions in order and drafts purchase requests."),
         ["stores.purchase_request"]),
    Role("food_services", "Food Services", "food_services", "Operations", "restaurant_menu", "slate",
         "Patient diets from the dietitians.",
         ("food_agent", "Food Services Agent", "Keeps the diet order list for the kitchen."),
         ["census.patients"]),

    # ---- admin
    Role("admin", "Administrator", "admin", "Administration", "admin_panel_settings", "slate",
         "Staff accounts, agent governance and the audit log.",
         ("liaison", "Chat", "Coordinates hand-offs between departments and tracks task dependencies."),
         [], nav=nav(("governance", "Agent governance", "shield"), ("staff", "Staff", "users"), ("front-desk", "Front desk", "clipboard"),
                     *SHARED_NAV, ("audit", "Audit log", "scroll")), home_panels=["governance"]),
]

ROLE_BY_NAME = {r.role: r for r in ROLES}
DOCTOR_ROLES = {r.role for r in ROLES if r.group == "Doctors"}
LIAISON = ("liaison", "Chat", "liaison", "Coordinates hand-offs between departments and tracks task dependencies.",
           ["patients.lookup", "beds.free", "tasks.create", "liaison.route", "precision.review"])

TIER_ORDER = {"T0": 0, "T1": 1, "T2": 2}


def _tier_of(tool_name: str, rows: dict) -> str:
    return rows.get(tool_name, (None, None, None, None, "T0"))[4]


def agent_rows() -> list[tuple]:
    """name, display, department, description, max_tier, tools"""
    rows = {r[0]: r for r in tool_rows()}
    out = {LIAISON[0]: (LIAISON[0], LIAISON[1], LIAISON[2], LIAISON[3], "T1", LIAISON[4])}
    for r in ROLES:
        if r.role == "admin":
            continue
        name, display, desc = r.agent
        display = f"Olive · {r.label}"  # every agent is Olive (the Sprout mascot); the role says whose it is
        tools = list(dict.fromkeys([*SHARED, *r.tools]))
        max_tier = max((_tier_of(t, rows) for t in tools), key=lambda t: TIER_ORDER[t])
        out[name] = (name, display, r.dept, desc, max_tier, tools)
    return list(out.values())


def _approvable(role: str, tools: list[str], rows: dict) -> set[str]:
    """Tools whose suggestions this work type signs. A doctor signs what their own agent suggests."""
    own = {n for n, row in rows.items() if row[5] == role}
    if role in DOCTOR_ROLES:
        own |= {t for t in tools if rows[t][5] in DOCTOR_ROLES}
    return own


def manifest_rows() -> list[tuple]:
    """role, display, department, color, manifest"""
    from app.assistants import assistant_manifest

    rows = {r[0]: r for r in tool_rows()}
    agents = {a[0]: a for a in agent_rows()}
    out = []
    for r in ROLES:
        team = [] if r.role == "admin" else [r.agent[0], *r.extra_agents]
        tools = list(dict.fromkeys(t for a in team for t in agents[a][5]))
        out.append((r.role, r.label, r.dept, r.color, {
            "group": r.group, "icon": r.icon, "summary": r.summary,
            "department_label": DEPARTMENTS[r.dept][0],
            "nav": role_nav(r),
            "home_panels": r.home_panels or ["team"],
            "agents": [*team, "liaison"],
            "tools": tools,
            "max_tier": max([_tier_of(t, rows) for t in tools] or ["T0"], key=lambda t: TIER_ORDER[t]),
            "can_approve": sorted(_approvable(r.role, tools, rows)),
            "assistant": assistant_manifest(r.role),
        }))
    return out


def sync(db) -> dict:
    """Make the tools, agents and work types in the database match this file. Keeps each agent's on/off switch."""
    from app.models import Agent, RoleManifest, Tool

    counts = {"tools": 0, "agents": 0, "work_types": 0}
    have = {t.name: t for t in db.scalars(select(Tool))}
    for n, d, dep, desc, t, ar in tool_rows():
        row = have.get(n) or Tool(name=n)
        row.display_name, row.department, row.description, row.tier, row.approver_role = d, dep, desc, t, ar
        if n not in have:
            db.add(row)
            counts["tools"] += 1
    have = {a.name: a for a in db.scalars(select(Agent))}
    for n, d, dep, desc, t, tl in agent_rows():
        row = have.get(n) or Agent(name=n, enabled=True)
        row.display_name, row.department, row.description, row.max_tier, row.tools = d, dep, desc, t, tl
        if n not in have:
            db.add(row)
            counts["agents"] += 1
    have = {m.role: m for m in db.scalars(select(RoleManifest))}
    for role, d, dep, c, m in manifest_rows():
        row = have.get(role) or RoleManifest(role=role)
        row.display_name, row.department, row.color, row.manifest = d, dep, c, m
        if role not in have:
            db.add(row)
            counts["work_types"] += 1
    db.commit()
    return counts


# Role assistants add their features' tools to each work type (app/assistants.py). Imported last: it reads everything above.
from app import assistants  # noqa: E402,F401
