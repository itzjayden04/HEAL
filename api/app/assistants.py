"""Role assistants: every work type gets a teammate who knows the job, not a form.

Each role has the same anatomy:
    mission   one line on what the job is for
    features  what the assistant does for that job, each backed by a real tool (or a page) and grouped by how it helps:
        watch     keeps an eye on things (live lists and boards, read only)
        write     drafts the paperwork; a person reads and signs it (T1)
        decide    scores, checks and clinical suggestions; clinical ones need a named person's signature (T2)
        handoff   sends a job to another team's Task list (T1)

A feature line names its tool. New paperwork tools are declared inline with `note`, `doc`, `ask` and `send`, and become real
Kit tools (app/kit.py builds them). Calculators live in app/calc.py, live watch lists in app/watch.py. Image features
(X-ray, CTG trace, ultrasound, slides) are listed with `image=True`. Those with `ai=` run a real pre-trained model
(app/imaging_ai.py); the rest show as not available yet, because no usable open model exists for them.

Nothing here controls a machine or places an order on its own.
"""

from dataclasses import dataclass

from app.hospital import BESPOKE, DEPARTMENTS, KIT, KIT_BY_NAME, ROLE_BY_NAME, ROLES, Kit


@dataclass(frozen=True)
class _Spec:
    kind: str  # note | doc | suggest | request
    name: str
    headings: tuple[str, ...] = ()
    approver: str | None = None
    to: tuple[str, str | None] | None = None


def note(name, *headings):
    return _Spec("note", name, headings)


def doc(name, *headings):
    return _Spec("doc", name, headings)


def ask(name, approver, *headings):
    return _Spec("suggest", name, headings, approver=approver)


def send(name, to_dept, to_role=None):
    return _Spec("request", name, to=(to_dept, to_role))


@dataclass
class Feature:
    title: str
    blurb: str
    target: object = None  # tool name, or a _Spec for a new paperwork tool
    view: str | None = None
    image: bool = False
    frontier: bool = False  # advisory "telescope" feature
    ai: str | None = None  # image model(s) behind it: "chest", "wrist" or "chest,wrist"

    @property
    def tool(self) -> str | None:
        return self.target.name if isinstance(self.target, _Spec) else self.target


def F(title, blurb, target=None, *, view=None, image=False, frontier=False, ai=None):
    return Feature(title, blurb, target, view, image or bool(ai), frontier, ai)


# ---------------------------------------------------------------- live watch tools (built in app/watch.py)
WATCH_ROWS = [
    ("ed.acuity_queue", "ED acuity queue", "ed", "Everyone in the ED, sickest and longest-waiting first, with deterioration flags.", "T0", None),
    ("ed.pathway_check", "Pathway check", "ed", "Which time-critical pathways (sepsis, stroke, chest pain, PE, trauma) this patient's vitals and complaint trigger.", "T0", None),
    ("ed.start_pathway", "Start a pathway", "ed", "Start the clock on a pathway and put its checklist in the team's job list.", "T1", None),
    ("beds.discharge_prediction", "Likely discharges", "bed_management", "Inpatients likely to go home today, and why.", "T0", None),
    ("beds.capacity_forecast", "Capacity forecast", "bed_management", "Beds free now, beds coming free and patients waiting, with the escalation level.", "T0", None),
    ("infection.outbreak_check", "Cluster check", "infection_control", "Two or more patients on one ward with the same infection signal.", "T0", None),
    ("radiology.ai_preread", "AI pre-read for sign-off", "radiology", "File a chest or wrist X-ray model read for the radiologist to accept or reject.", "T2", "radiologist"),
    ("nursing.handover_status", "Handover oversight", "nursing", "Handover notes written in the last 12 hours on each ward.", "T0", None),
    ("doctor.diagnosis_compare", "Diagnosis: compare my thinking", "medicine", "Tick the findings, give your diagnosis, and see HEAL's ranked differential from the same findings side by side. Changes nothing unless you file it as a draft note.", "T1", None),
    ("doctor.prescription_compare", "Prescription: compare my plan", "pharmacy", "Write your prescription line by line; HEAL checks each line against the formulary dose for this patient, the daily maximum, allergies, duplicates and interactions. Sending makes orders for your signature, then pharmacy verifies.", "T2", "ed_physician"),
]
DOCTOR_FEATURES = [
    ("Diagnosis: compare my thinking", "Pick the presentation, tick what you found, write your diagnosis. HEAL ranks a differential from the same findings, flags can't-miss diagnoses and the tests that separate them.", "doctor.diagnosis_compare"),
    ("Prescription: compare my plan", "Write your prescription. HEAL checks each line against this patient's formulary dose, kidney function, allergies, maximums and interactions. You sign; pharmacy verifies.", "doctor.prescription_compare"),
]

# ---------------------------------------------------------------- the catalogue
CATALOGUE: dict[str, tuple[str, list[Feature]]] = {
    # ============================== doctors
    "ed_physician": ("Stabilise, diagnose and disposition under time pressure", [
        F("Imaging folder batch read", "Drop a folder of chest or wrist X-rays; findings per image, most urgent first. A radiologist signs.", "radiology.ai_preread", ai="chest,wrist"),
        F("Triage queue and acuity", "Live queue with early warning score, waiting-time risk and deterioration flags.", "ed.acuity_queue"),
        F("Pathway trigger engine", "Sepsis, PE, stroke, chest pain and trauma checklists from vitals and the complaint.", "ed.pathway_check"),
        F("Start a pathway", "Starts the clock and puts each checklist step in the team's job list.", "ed.start_pathway"),
        F("Sepsis screen (qSOFA)", "Three bedside signs plus suspected infection.", "assist.qsofa_sepsis"),
        F("Differential and work-up", "Ranked differentials with suggested labs and imaging, and why.",
          ask("ed.differential", "ed_physician", "Problem", "Ranked differentials with reasons", "Can't-miss diagnoses", "Suggested labs", "Suggested imaging")),
        F("Resus documentation", "Your typed or spoken timeline turned into a structured resuscitation record.",
          note("ed.resus_record", "Timeline", "Airway", "Breathing", "Circulation", "Disability", "Drugs given", "Procedures", "Outcome", "Team")),
        F("Disposition packet", "Admission note and bed request, or discharge instructions.",
          note("ed.disposition", "Diagnosis", "ED course", "Disposition", "Admitting team or follow-up", "Pending results", "Instructions")),
        F("Request admission", "Tells bed management the patient needs a ward bed.", "bed.admission_request"),
        F("EMS pre-arrival brief", "Dispatcher details as a one-screen brief with a prep checklist.",
          doc("ed.prearrival_brief", "ETA", "Age and sex", "Mechanism or complaint", "Vitals en route", "Treatment given", "Prep checklist")),
        F("Massive transfusion trigger", "ABC score and shock index.", "assist.mtp_trigger"),
    ]),
    "physician": ("Own the inpatient medical plan", [
        F("Admission H&P", "Intake data and prior records into a full admission clerking.", "medicine.clerking"),
        F("Problem list reconciler", "Merges active and past problems, flags duplicates and contradictions.",
          note("medicine.problem_list", "Active problems", "Past problems", "Duplicates merged", "Contradictions to resolve")),
        F("Daily progress note", "Overnight events, vitals, results and medicines into a SOAP note.", "medicine.ward_round"),
        F("Differential board", "Ranked differential with evidence for each problem.",
          ask("medicine.differential", "physician", "Problem", "Ranked differentials", "Evidence for", "Evidence against", "Next tests")),
        F("Polypharmacy and interaction check", "The full medicine list checked for interactions and kidney or liver dosing.",
          ask("medicine.polypharmacy", "physician", "Medicine list", "Interactions", "Duplications", "Kidney and liver dosing", "Suggested changes")),
        F("Kidney and liver function for dosing", "Creatinine clearance and Child–Pugh.", "assist.renal_hepatic"),
        F("Stroke risk in AF", "CHA2DS2-VASc: whether to offer an anticoagulant.", "assist.cha2ds2vasc"),
        F("Bleeding risk on anticoagulation", "HAS-BLED with the risk factors you can change.", "assist.hasbled"),
        F("Discharge summary and med rec", "Complete discharge packet and follow-up.", "discharge.summary"),
        F("Chronic disease review", "HbA1c, eGFR and BP trends with care gaps.",
          note("medicine.chronic_review", "Conditions", "Trends (HbA1c, eGFR, BP)", "Targets met", "Care gaps", "Plan")),
        F("Early warning score", "NEWS2 from the latest observations.", "assist.news2"),
    ]),
    "surgeon": ("Plan, perform, document and follow the operative episode", [
        F("Pre-op risk and consent packet", "Risk summary, consent draft, pre-op orders and anaesthetic hand-off.",
          note("surgery.preop_packet", "Procedure", "Risk summary", "Consent points", "Pre-op orders to sign", "Anaesthetic hand-off")),
        F("Pre-op checklist", "Is the patient ready for theatre?", "surgery.preop_checklist"),
        F("Op note from dictation", "Your account as a formatted operation note with findings, counts and specimens.", "surgery.op_note"),
        F("WHO checklist runner", "Sign in, time out and sign out.", "ot.safety_checklist"),
        F("Instrument and implant tray list", "Procedure and your preferences as a tray list for CSSD.",
          doc("surgery.tray_list", "Procedure", "Surgeon preferences", "Instrument sets", "Implants and sizes to have ready", "Extras")),
        F("Post-op order set", "Analgesia, VTE prophylaxis, diet and drains, for you to sign.", "surgery.suggest_postop_orders"),
        F("Surgical site infection risk", "NNIS index from ASA, wound class and time.", "assist.ssi_risk"),
        F("Complication risk panel", "SSI, VTE, ileus and readmission risk with mitigations.",
          ask("surgery.complication_risk", "surgeon", "Surgical site infection", "VTE", "Ileus", "Readmission", "Mitigations")),
        F("Surgical approach advisor", "Approach options with rationale. Advisory only, never controls equipment.",
          ask("surgery.approach_advice", "surgeon", "Options", "Rationale", "Patient factors", "Suggested approach"), frontier=True),
        F("Book theatre", "Puts the case on the theatre list.", "surgery.book_theatre"),
    ]),
    "orthopaedic": ("Classify, fix and rehabilitate the musculoskeletal injury", [
        F("Wrist fracture detection", "Upload children's wrist X-rays; fractures and related signs boxed on the image. A radiologist signs.", "radiology.ai_preread", ai="wrist"),
        F("Implant sizing from imaging", "Templating from imaging and patient measurements.", image=True),
        F("Post-op union tracker", "Serial X-ray comparison and healing flags.", image=True),
        F("Fracture clinic note", "Mechanism, exam, neurovascular status and plan.", "ortho.fracture_note"),
        F("Rehab protocol", "Weight-bearing and physio timeline for the procedure.",
          note("orthopaedics.rehab_protocol", "Procedure", "Weight-bearing", "Weeks 0–2", "Weeks 2–6", "Weeks 6–12", "Milestones", "Red flags")),
        F("Cast and brace guide", "Material, position, duration and aftercare.",
          note("orthopaedics.cast_guide", "Injury", "Cast or brace", "Position", "Duration", "Check-ups", "Aftercare for the patient")),
        F("Joint op note", "Joint-specific structured operation note.",
          note("orthopaedics.joint_op_note", "Joint and side", "Approach", "Findings", "Implants (size, lot)", "Closure", "Post-op weight-bearing")),
        F("Request cast or splint", "Sends the job to the plaster room.", "ortho.cast_request"),
        F("Refer to physiotherapy", "Asks physio to start rehab.", "physio.referral"),
    ]),
    "obstetrician": ("Manage pregnancy, labour and delivery safely", [
        F("CTG trace upload", "Upload a tracing for automatic reading.", image=True),
        F("Ultrasound folder analysis", "Biometry, growth centile and liquor volume.", image=True),
        F("CTG classification", "NICE category from the features you read off the trace.", "assist.ctg_features"),
        F("Labour progress check", "Dilatation rate against the alert line, with deviation alerts.", "assist.partogram"),
        F("Pre-eclampsia and GDM risk", "NICE risk factors with aspirin and glucose test advice.", "assist.pe_gdm_risk"),
        F("Delivery mode advisor", "Options with an evidence summary. Advisory only.", "obgyn.suggest_management"),
        F("PPH risk and bundle", "Risk level and the preparation checklist.", "assist.pph_risk"),
        F("Antenatal visit summary", "Many visits on one page.",
          note("obgyn.antenatal_summary", "Gravida and parity", "Dates and gestation", "Risks", "Results", "Scans", "Plan")),
        F("Labour review", "Doctor's labour ward review.", "obgyn.labour_review"),
    ]),
    "paediatrician": ("Weight-based, development-aware care for children", [
        F("Weight-based dose with safety gate", "mg/kg from the formulary with maximum-dose and allergy checks. You sign.", "pharmacy.suggest_dose"),
        F("Maintenance fluids", "Holliday–Segar hourly and daily volume.", "assist.paeds_fluids"),
        F("Dehydration and rehydration plan", "WHO signs and plan A, B or C for this weight.", "assist.paeds_dehydration"),
        F("Neonatal jaundice threshold", "Bilirubin against the NICE treatment line.", "assist.neonatal_jaundice"),
        F("Developmental red flags", "Milestones overdue for age.", "assist.milestones"),
        F("Growth review", "Height, weight and head circumference with centiles you plot.",
          note("paediatrics.growth_review", "Measurements today", "Previous measurements", "Centiles (as plotted)", "Velocity", "Concerns", "Plan")),
        F("Vaccination review", "Doses given, doses due and a catch-up plan from the national schedule.",
          note("paediatrics.vaccination_review", "Doses recorded", "Due now", "Catch-up plan (per national schedule)", "Next due date")),
        F("Parent-friendly discharge letter", "Plain words, with a 'come back if…' list.", "paeds.parent_letter"),
        F("Child clerking", "Admission clerking with birth, immunisation and growth history.", "paeds.clerking"),
    ]),
    "intensivist": ("Run the ICU with continuous, quantitative vigilance", [
        F("SOFA score", "From today's charted values, with the trend.", "assist.sofa"),
        F("Deterioration check", "NEWS2 with contributing factors.", "assist.news2"),
        F("Weaning readiness", "RSBI and readiness checks for a breathing trial.", "assist.wean_readiness"),
        F("Fluid and electrolyte balance", "Running balance, urine output per kg and electrolyte flags.", "assist.fluid_balance"),
        F("Sedation and delirium", "RASS and CAM-ICU, with a sedation-hold prompt.", "assist.sedation_delirium"),
        F("Daily goals round sheet", "Problem-based goals for the whole team.",
          note("icu.daily_goals", "Problems", "Goals today", "Sedation target", "Fluid target", "Lines to remove", "Family update due", "Escalation plan")),
        F("Systems review", "Systems-based daily ICU review.", "icu.daily_review"),
        F("Family update", "Plain-language daily summary for relatives.", "icu.family_update"),
    ]),
    "anaesthetist": ("Own airway, sedation and perioperative safety", [
        F("ASA and airway risk", "Structured pre-op check with difficult-airway predictors.", "assist.airway_risk"),
        F("Induction dose planner", "Dose ranges by the right body weight for each drug.", "assist.induction_doses"),
        F("Intra-op event timeline", "Timestamped drugs, events, vitals and interventions.",
          note("anaesthesia.intraop_timeline", "Induction", "Airway", "Maintenance", "Events and interventions", "Fluids and blood", "Emergence")),
        F("PACU handoff", "Structured handover with analgesia and airway plan.", "ot.recovery_handover"),
        F("Regional block planner", "Maximum local anaesthetic dose and volume, with the toxicity checklist.", "assist.block_planner"),
        F("Massive transfusion trigger", "ABC score and shock index.", "assist.mtp_trigger"),
        F("Blood ordering", "Crossmatch request for you to sign.", "bloodbank.suggest_transfusion"),
        F("Pre-anaesthetic assessment", "Full pre-op assessment note.", "anaesthesia.preop_assessment"),
        F("Difficult airway predictor (imaging)", "Imaging and history model. Advisory only.", image=True, frontier=True),
    ]),
    "psychiatrist": ("Assess risk, titrate safely, document thoroughly", [
        F("Structured risk assessment", "Risk to self and others with a safety-plan draft.", "psych.risk_assessment"),
        F("MSE assistant", "Your observations as a mental state examination.", "psych.mental_state"),
        F("Medication cross-taper planner", "Switching plan with interaction and washout checks.",
          ask("psychiatry.cross_taper", "psychiatrist", "Current medicine", "New medicine", "Week-by-week plan", "Interactions and washout", "Monitoring")),
        F("Therapy note", "Session summary as a structured progress note.",
          note("psychiatry.therapy_note", "Session focus", "Interventions", "Patient response", "Risk", "Homework", "Next session")),
        F("Capacity assessment", "Four-domain, decision-specific capacity.", "assist.capacity"),
        F("Involuntary admission paperwork", "Assembles the facts the statutory forms ask for.",
          note("psychiatry.involuntary_papers", "Grounds", "Mental disorder (as assessed)", "Risk", "Less restrictive options tried", "Assessing doctors", "Family informed")),
        F("Alcohol withdrawal (CIWA-Ar)", "Score and protocol band.", "assist.ciwa"),
        F("Opioid withdrawal (COWS)", "Score and severity.", "assist.cows"),
    ]),
    "clinic_doctor": ("High-throughput, high-continuity ambulatory care", [
        F("Pre-visit chart prep", "One page per patient: history, medicines, last results, open referrals.",
          note("opd.chart_prep", "Reason for visit", "History", "Medicines", "Last results", "Open referrals", "Questions to ask")),
        F("Referral triage", "Incoming referral ranked by urgency with a suggested disposition.",
          ask("opd.referral_triage", "clinic_doctor", "Referral", "Urgency", "Suggested slot", "Tests before the visit")),
        F("SOAP clinic note", "Visit into a structured note.", "opd.clinic_note"),
        F("Care-gap check", "Overdue screening, vaccines and chronic-disease checks.",
          note("opd.care_gaps", "Screening due", "Vaccines due", "Chronic disease checks due", "Plan")),
        F("Patient instructions", "Plain-language after-visit summary and follow-up.",
          note("opd.after_visit", "What we found", "What to do", "Medicines", "Follow-up", "When to come back sooner")),
        F("Book follow-up", "Asks registration to book the next visit.", "opd.book_followup"),
        F("No-show risk", "Flags likely no-shows for reminders.", "assist.no_show_risk"),
        F("Medical certificate", "MC for you to sign.", "opd.medical_certificate"),
    ]),

    # ============================== nursing
    "ed_nurse": ("Triage, monitor and move patients safely", [
        F("Triage assist", "Complaint and vitals into a triage level with reasons, for you to confirm.", "ed.suggest_triage"),
        F("Early warning score", "NEWS2 with the response it calls for.", "assist.news2"),
        F("Rapid intake", "Registration and history into an intake record.",
          note("ed.rapid_intake", "Complaint", "History", "Medicines", "Allergies", "Social", "Belongings and valuables")),
        F("ED to ward handoff", "SBAR with pending results and risks.", "ward.handover"),
        F("Medicine allergy and kidney check", "Before giving a medicine.", "pharmacy.safety_check"),
        F("Falls and aggression risk", "Morse and Brøset in one check.", "assist.falls_aggression"),
        F("Queue flow board", "Bays, waits and bottlenecks.", view="ed-board"),
        F("Triage note", "Triage note from vitals.", "ed.triage_note"),
    ]),
    "ward_nurse": ("Continuity of care across a shift and across days", [
        F("Shift handoff SBAR", "Drafted from the shift's events, medicines and observations.", "ward.handover"),
        F("Care plan", "Nursing diagnoses and interventions from your assessment.",
          note("ward.care_plan", "Assessment", "Nursing diagnoses", "Goals", "Interventions", "Evaluation")),
        F("Medicine due list", "Signed medicines by bed.", "ward.med_round"),
        F("Deterioration alert", "NEWS2 with the escalation path.", "assist.news2"),
        F("Pressure injury risk", "Braden score and turning schedule.", "assist.braden"),
        F("Falls risk", "Morse Fall Scale.", "assist.falls_aggression"),
        F("Wound documentation", "Guided wound assessment.",
          note("ward.wound_record", "Site", "Size (L × W × D cm)", "Wound bed", "Exudate", "Edges and skin", "Stage or category", "Dressing", "Next review")),
        F("Discharge readiness", "Mobility, medicines, transport and teaching.", view="discharges"),
        F("Family communication log", "Who was told what, and their concerns.",
          note("ward.family_log", "Who", "What was said", "Concerns raised", "Follow-up")),
    ]),
    "icu_nurse": ("Minute-level monitoring and complex charting", [
        F("Monitoring summary", "Hourly vitals, ventilator and infusion summary.",
          note("icu.monitoring_summary", "Vital signs trend", "Ventilator", "Infusions", "Events", "Escalations")),
        F("Ventilator and circuit checklist", "Settings, alarms and circuit-change schedule.",
          note("icu.vent_checklist", "Mode and settings", "Alarms set", "Circuit change due", "Humidification", "Cuff pressure", "Suction")),
        F("CRRT charting", "Session parameters, filtration and complications.",
          note("icu.crrt_chart", "Mode", "Blood flow", "Dose", "Fluid removal target and achieved", "Anticoagulation", "Filter life", "Complications")),
        F("Pressure injury risk (Braden)", "With turning prompts.", "assist.braden"),
        F("Sedation and delirium", "RASS and CAM-ICU.", "assist.sedation_delirium"),
        F("Intake and output balance", "Running balance and trend flags.", "assist.fluid_balance"),
        F("Line and tube bundle check", "Daily bundle check.", "icu.bundle_check"),
        F("Family update", "Daily plain-language summary.", "icu.family_update"),
        F("Call the intensivist", "Asks for a review now.", "icu.call_intensivist"),
    ]),
    "midwife": ("Support labour, delivery and the postpartum pair", [
        F("Labour progress check", "Dilatation, contractions and fetal heart, with alerts.", "assist.partogram"),
        F("Partogram entry", "Latest labour observations.", "midwife.partogram_entry"),
        F("CTG upload", "Upload a tracing for automatic reading.", image=True),
        F("CTG classification", "NICE category from the features.", "assist.ctg_features"),
        F("Birth plan", "Preferences, contraindications and contingencies.",
          note("obgyn.birth_plan", "Preferences", "Pain relief", "Contraindications", "Contingency plans", "Feeding plan")),
        F("PPH risk and bundle", "Risk level and preparation checklist, for the obstetrician to sign.", "assist.pph_risk"),
        F("Apgar score", "Guided scoring, filed as a note.", "assist.apgar"),
        F("Breastfeeding support notes", "Latch assessment and plan.",
          note("obgyn.breastfeeding", "Feeds in last 24 h", "Latch", "Mother's comfort", "Baby's output", "Plan")),
        F("Antenatal education", "Trimester-appropriate leaflet for the mother.",
          note("obgyn.antenatal_education", "Trimester", "What to expect", "Healthy habits", "Warning signs", "Next visit")),
        F("Call the obstetrician", "Asks for a review now.", "midwife.call_doctor"),
    ]),
    "ot_nurse": ("Sterile field, counts and turnover", [
        F("Instrument count", "Pre and post-op counts with discrepancy alert.",
          note("ot.count_sheet", "Initial count", "Additions", "Closing count", "Discrepancies", "Action taken")),
        F("WHO checklist runner", "Sign in, time out and sign out.", "ot.safety_checklist"),
        F("Sterile field record", "Set-up, breaks in technique and corrective actions.",
          note("ot.sterile_field", "Set-up", "Breaks in technique", "Corrective action", "Scrub team")),
        F("Implant tracking", "Lot and serial numbers for traceability.",
          note("ot.implant_record", "Implant", "Manufacturer", "Lot and serial", "Expiry", "Site")),
        F("Turnover plan", "Cleaning and restocking steps with time targets.",
          doc("ot.turnover_plan", "Theatre", "Cleaning steps", "Restock", "Next case set-up", "Target time")),
        F("Recovery handover", "Airway, analgesia and drains.", "ot.recovery_handover"),
        F("Request instrument set", "Asks CSSD for a sterile set.", "ot.instrument_request"),
    ]),
    "dialysis_nurse": ("Safe, precise kidney replacement sessions", [
        F("Prescription check", "Today's session against the order, for the renal doctor to confirm.",
          ask("dialysis.prescription_check", "physician", "Ordered", "Planned today", "Differences", "Questions for the renal doctor")),
        F("Ultrafiltration goal", "Target and UF rate with the hypotension threshold.", "assist.uf_goal"),
        F("Hypotension risk", "Flags from past sessions and today's numbers.", "assist.idh_risk"),
        F("Dialysis adequacy", "URR and Kt/V.", "assist.dialysis_adequacy"),
        F("Access site record", "Cannulation, site check and complications.",
          note("dialysis.access_record", "Access type and site", "Thrill and bruit", "Cannulation", "Complications", "Plan")),
        F("Session note", "Record of the session.", "dialysis.session_note"),
        F("Missed-session follow-up", "Asks the team to reach a patient who missed a session.", send("dialysis.missed_followup", "social_work", "social_worker")),
    ]),
    "nurse_manager": ("Staff the floor, protect quality, look after people", [
        F("Ward acuity", "Early warning scores by ward.", "nursing.acuity"),
        F("Roster and staffing", "Shift cover against acuity, with gaps.", "nursing.staffing_note"),
        F("Skill-mix gap analysis", "Competencies needed against those on shift.",
          doc("nursing.skill_mix", "Shift", "Competencies needed", "Staff on duty", "Gaps", "Cover arranged")),
        F("Incident review", "Timeline and root cause analysis draft.", "quality.rca"),
        F("Overtime and agency cost", "Hours and cost against budget.",
          doc("nursing.overtime", "Period", "Overtime hours", "Agency shifts", "Cost against budget", "Reasons", "Actions")),
        F("Onboarding and competency", "Progress per nurse.",
          doc("nursing.onboarding", "Nurse", "Competencies signed off", "Outstanding", "Mentor", "Review date")),
        F("Handover oversight", "Handovers written on each ward in the last 12 hours.", "nursing.handover_status"),
        F("Jobs running late", "Open jobs past the agreed time.", "quality.overdue"),
    ]),

    # ============================== diagnostics
    "radiologist": ("Read, report and escalate imaging at scale", [
        F("Imaging folder AI batch read", "Chest or wrist X-ray folder; per-image findings with confidence, most urgent first.", "radiology.ai_preread", ai="chest,wrist"),
        F("Prior-study comparator", "Current against prior with interval change.", image=True),
        F("Detection overlays", "Boxes drawn on wrist X-rays where the model sees a fracture or related sign.", "radiology.ai_preread", ai="wrist"),
        F("Second-read QA", "AI as a second reader; disagreements logged.", image=True),
        F("Worklist", "Signed scans waiting for a report.", "radiology.worklist"),
        F("Structured report", "Findings and impression in the department template.", "radiology.draft_report"),
        F("Comparison with prior", "Your read of current against prior, written up as interval change.",
          note("radiology.comparison", "Current study", "Prior study and date", "Interval change", "Impression")),
        F("Critical finding escalation", "Phone-and-log to the treating team.", "radiology.critical_alert"),
        F("Teaching file", "Curated cases with annotations.",
          doc("radiology.teaching_case", "Modality and study", "Clinical history", "Key findings", "Diagnosis", "Teaching points")),
    ]),
    "radiographer": ("Acquire diagnostic-quality images safely and efficiently", [
        F("Protocol selector", "Indication and patient factors into a suggested protocol.",
          doc("radiology.protocol", "Indication", "Patient factors", "Suggested protocol", "Contrast", "Notes for the radiologist")),
        F("Safety screen", "Pregnancy, implants, contrast allergy and kidney function.", "radiography.safety_screen"),
        F("Positioning guide", "View-specific positioning notes.",
          doc("radiology.positioning", "Examination", "Patient position", "Central ray", "Collimation", "Common errors")),
        F("Reject and repeat log", "Reason coding for trend reports.",
          doc("radiology.reject_log", "Examination", "Reason for repeat", "Exposure factors", "Corrective action")),
        F("Dose record", "Dose against the reference level.",
          doc("radiology.dose_record", "Examination", "Dose (DLP or DAP)", "Reference level", "Above reference?", "Justification")),
        F("Equipment QC log", "Daily and weekly QC with fault escalation.",
          doc("radiology.qc_log", "Equipment", "Checks done", "Results", "Faults", "Escalated to")),
        F("Patient prep instructions", "Procedure-specific preparation sheet.",
          note("radiology.prep_sheet", "Examination", "Before you come", "Fasting", "Medicines", "On the day")),
        F("Images ready", "Tells the radiologist a study is ready.", "radiography.images_ready"),
    ]),
    "lab_tech": ("Turn round accurate results, catch the anomalies", [
        F("Auto-validation and delta check", "Release or hold, with reasons.", "assist.autovalidate"),
        F("QC drift (Westgard)", "Multirules over recent QC values.", "assist.westgard"),
        F("Critical value call", "Alert to the treating team, logged.", "lab.critical_call"),
        F("Anaemia pattern", "Classification and the usual next tests.", "assist.anaemia_pattern"),
        F("Interference troubleshooter", "What haemolysis, lipaemia or icterus affects.", "assist.interference"),
        F("Instrument risk review", "QC, error logs and maintenance history in one review.",
          doc("lab.instrument_review", "Instrument", "QC trend", "Error log", "Maintenance due", "Risk of downtime", "Actions")),
        F("Request re-collection", "Asks the ward to collect again.", "lab.recollect"),
        F("Lab worklist", "Ordered tests.", "lab.worklist"),
    ]),
    "pathologist": ("Diagnose tissue, stage disease, report definitively", [
        F("Slide and gross image AI", "Regions of interest and grade estimates.", image=True),
        F("Synoptic report", "Structured report for signing.", "pathology.histo_report"),
        F("TNM staging and coding", "Staging and ICD-O codes for you to confirm.",
          ask("pathology.staging", "pathologist", "Tumour", "T", "N", "M", "Stage group", "ICD-O morphology and topography")),
        F("IHC panel suggester", "Panel from the differential.",
          ask("pathology.ihc_panel", "pathologist", "Differential", "Suggested panel", "Expected pattern for each")),
        F("Frozen section request", "Intra-op request queue.", send("pathology.frozen_section", "pathology", "pathologist")),
        F("QA case review", "Discrepancies and peer review.",
          doc("pathology.qa_review", "Case", "Original diagnosis", "Review diagnosis", "Discrepancy grade", "Learning")),
        F("Turnaround", "Pathology jobs past target.", "quality.overdue"),
    ]),
    "blood_bank": ("Right unit, right patient, right now", [
        F("Crossmatch and antibody assist", "Pattern interpretation with rule-outs, for you to confirm.",
          ask("bloodbank.antibody_id", "blood_bank", "Panel reactions", "Antibodies ruled out", "Likely specificity", "Further tests")),
        F("Crossmatch worklist", "Signed requests.", "bloodbank.worklist"),
        F("Massive transfusion trigger", "ABC score and shock index.", "assist.mtp_trigger"),
        F("Transfusion reaction investigation", "Work-up checklist and report.",
          note("bloodbank.reaction_workup", "Symptoms and timing", "Unit details", "Clerical check", "DAT", "Repeat group", "Conclusion")),
        F("Emergency release record", "Uncrossmatched release and follow-up.",
          note("bloodbank.emergency_release", "Units released", "Group", "Authorised by", "Time", "Follow-up crossmatch")),
        F("Inventory and wastage", "Stock by group and component, expiries and discards.",
          doc("bloodbank.inventory", "Stock by group and component", "Expiring in 72 h", "Discarded and why", "Rotation plan", "Orders")),
        F("Rare blood search", "Registry match and acquisition.",
          doc("bloodbank.rare_search", "Phenotype needed", "Registries contacted", "Matches", "Logistics")),
        F("Issue record", "Products issued.", "bloodbank.issue_record"),
    ]),

    # ============================== pharmacy and allied health
    "pharmacist": ("Medication safety from order to discharge", [
        F("Verification queue", "Orders waiting for you.", view="verify"),
        F("Medicine reconciliation", "Home medicines against the chart.", "pharmacy.med_reconciliation"),
        F("Dose suggestion", "Weight, kidney and liver adjusted from the formulary.", "pharmacy.suggest_dose"),
        F("Allergy and kidney check", "One drug against the patient.", "pharmacy.safety_check"),
        F("Interaction and duplication check", "Whole profile with severity.",
          ask("pharmacy.interactions", "physician", "Medicines", "Interactions (severity)", "Duplications", "Suggested changes")),
        F("Kidney and liver function for dosing", "CrCl and Child–Pugh.", "assist.renal_hepatic"),
        F("Stroke risk in AF", "CHA2DS2-VASc: whether to offer an anticoagulant.", "assist.cha2ds2vasc"),
        F("Bleeding risk on anticoagulation", "HAS-BLED with the risk factors you can change.", "assist.hasbled"),
        F("Prior authorisation packet", "Payer form and justification.",
          doc("pharmacy.prior_auth", "Patient", "Medicine and dose", "Indication", "Alternatives tried", "Justification")),
        F("Discharge counselling", "Plain-language medicine sheet.", "pharmacy.counselling"),
        F("IV compatibility question", "Y-site and admixture, to check against your reference.",
          ask("pharmacy.iv_compat", "pharmacist", "Drugs and concentrations", "Compatibility (with reference)", "Advice")),
    ]),
    "physiotherapist": ("Restore movement, measure progress", [
        F("Assessment and plan", "Structured assessment generating a plan.", "physio.assessment"),
        F("Exercise programme", "Condition-specific programme with progressions.",
          note("physio.exercise_programme", "Condition", "Exercises", "Sets and repetitions", "Progression", "Precautions")),
        F("Outcome measures", "TUG, Berg and 6-minute walk.", "assist.mobility_outcomes"),
        F("Falls risk", "Morse Fall Scale.", "assist.falls_aggression"),
        F("Discharge mobility plan", "Aids, home exercises and follow-up.", "physio.mobility_plan"),
        F("Progress note", "Session to SOAP.", note("physio.progress_note", "Subjective", "Objective", "Assessment", "Plan")),
    ]),
    "occupational_therapist": ("Function, safety and independence at home", [
        F("Daily living assessment", "Activities of daily living.", "occtherapy.adl_assessment"),
        F("Home safety checklist", "Room-by-room risks and changes.",
          note("occ_therapy.home_safety", "Entrance and stairs", "Bathroom", "Bedroom", "Kitchen", "Recommendations")),
        F("Equipment prescription", "Assistive devices with justification.",
          note("occ_therapy.equipment_rx", "Need", "Device", "Measurements", "Justification")),
        F("Request home equipment", "Orders the aids before discharge.", "occtherapy.equipment_request"),
        F("Cognitive screen (MoCA)", "Total with education adjustment.", "assist.moca"),
        F("Return-to-work plan", "Graded duties and timeline.",
          note("occ_therapy.return_to_work", "Job demands", "Current ability", "Graded duties", "Timeline", "Review")),
        F("Progress note", "Session documentation.", note("occ_therapy.progress_note", "Goals", "Session", "Progress", "Plan")),
    ]),
    "dietitian": ("Nutrition as treatment", [
        F("Malnutrition screen (MUST)", "Auto-scored with referral triggers.", "assist.must"),
        F("Calorie, protein and feed rate", "Targets and tube feed rate, for you to sign.", "assist.nutrition_targets"),
        F("Diet plan", "Therapeutic diet.", "dietetics.diet_plan"),
        F("Send diet order", "Sends the diet to the kitchen.", "dietetics.diet_order"),
        F("Menu compliance audit", "Delivered against ordered diets.",
          doc("dietetics.menu_audit", "Ward", "Trays checked", "Matches", "Mismatches", "Actions")),
        F("Weight and intake review", "Malnutrition risk over time.",
          note("dietetics.intake_review", "Weights", "Intake", "Change", "Risk", "Plan")),
        F("Patient education", "Condition-specific diet handout.",
          note("dietetics.education", "Condition", "Eat more of", "Eat less of", "Sample day", "Questions")),
    ]),
    "social_worker": ("Remove the non-medical barriers to discharge", [
        F("Psychosocial assessment", "Structured intake with risk domains.", "socialwork.assessment"),
        F("Discharge planning and placement", "Facility match, eligibility and waitlist.",
          note("social_work.placement", "Needs", "Options", "Eligibility", "Waitlist status", "Family view", "Plan")),
        F("Benefits and financial aid", "Programme matching and application letter.", "socialwork.aid_letter"),
        F("Domestic violence screen (HITS)", "Private screen with escalation.", "assist.hits_screen"),
        F("Family meeting notes", "Goals-of-care discussion record.",
          note("social_work.family_meeting", "Present", "Medical update", "Goals of care", "Decisions", "Actions and owners")),
        F("Community resources", "Local services by need.",
          doc("social_work.resources", "Need", "Services", "Contact", "Referral made")),
    ]),

    # ============================== operations
    "reception": ("First contact, zero friction", [
        F("Smart registration", "ID and insurance into a pre-filled registration.", "reception.register"),
        F("Arrival queue", "Puts a patient in the ED queue.", "reception.queue"),
        F("Eligibility check", "Coverage summary for the visit.",
          doc("reception.eligibility", "Patient", "Payer", "Coverage", "Guarantee letter needed?", "Notes")),
        F("Appointment booking", "Slot request with conflict checks.",
          doc("reception.booking", "Patient", "Clinic", "Preferred dates", "Conflicts", "Booked slot")),
        F("Patient message", "SMS or email reminder and instructions.",
          doc("reception.patient_message", "To", "Purpose", "Message")),
        F("Complaint intake", "Captures a complaint and routes it to patient affairs.", send("reception.complaint", "quality", "quality")),
    ]),
    "bed_manager": ("Every patient in the right bed, fast", [
        F("Live bed board", "Occupancy, cleaning and holds.", view="beds"),
        F("Likely discharges", "Who is likely to go home today.", "beds.discharge_prediction"),
        F("Capacity forecast", "Free, coming free and waiting, with the escalation level.", "beds.capacity_forecast"),
        F("Bed assignment", "Suggests a bed for an admitted patient.", "ward.suggest_bed"),
        F("Transfer", "Moves a patient between wards.", "beds.transfer_request"),
        F("Escalate a bottleneck", "Sends a capacity problem to the administrator.", send("beds.escalate", "admin", "admin")),
    ]),
    "records_coder": ("Complete charts, correct codes", [
        F("Chart completion", "Unsigned documents and missing summaries.", "records.incomplete"),
        F("Coding suggestions", "ICD-10 candidates from the documents, for a coder to confirm.", "records.suggest_codes"),
        F("Physician query", "Clarification question from a documentation gap.",
          note("records.physician_query", "Documentation found", "Gap", "Question for the doctor", "Options")),
        F("Release of information", "Request, consent check and disclosure log.", "records.release_log"),
        F("Chart audit", "Sample and score against documentation standards.",
          doc("records.chart_audit", "Sample", "Standards", "Scores", "Common gaps", "Feedback")),
    ]),
    "billing": ("Clean claims, fewer denials", [
        F("Claim scrubber", "Pre-submission check with an error list.",
          note("billing.claim_check", "Services billed", "Codes", "Missing items", "Errors", "Ready to submit?")),
        F("Denial appeal", "Appeal letter from the documentation.",
          doc("billing.appeal", "Claim", "Denial reason", "Evidence", "Appeal")),
        F("Cost estimate", "Services for an estimate; prices come from the tariff.", "billing.estimate"),
        F("Payment plan", "Instalment proposal and terms.",
          doc("billing.payment_plan", "Amount", "Instalments", "Dates", "Terms")),
        F("Reconciliation", "Payments, adjustments and write-offs.",
          doc("billing.reconciliation", "Period", "Payments", "Adjustments", "Write-offs", "Unmatched")),
        F("Coding cross-check", "Charges against documentation, for the coder to confirm.",
          ask("billing.code_check", "records_coder", "Charges", "Documentation", "Mismatches", "Suggested corrections")),
        F("Guarantee letter request", "Request to the insurer or employer.", "billing.guarantee_letter"),
    ]),
    "porter": ("Move patients and equipment on time", [
        F("Transport job list", "Jobs, most urgent first.", "tasks.worklist"),
        F("Jobs running late", "Past the target time.", "quality.overdue"),
        F("Route plan", "Batch jobs going the same way.",
          doc("porter.route_plan", "Jobs", "Suggested order", "Batching", "Equipment needed")),
        F("Patient escort schedule", "Escorts lined up with appointments and discharge times.",
          doc("porter.escort_schedule", "Time", "Patient and bed", "From", "To", "Linked appointment or discharge", "Equipment")),
        F("Equipment delivery record", "Item, destination and confirmation.",
          doc("porter.delivery", "Item", "From", "To", "Received by", "Time")),
    ]),
    "housekeeping": ("Turn rooms over safely and fast", [
        F("Room turnover queue", "Beds waiting for cleaning.", "housekeeping.cleaning_queue"),
        F("Mark bed clean", "Frees the bed for the next patient.", "housekeeping.mark_clean"),
        F("Infection-risk priority", "Patients who may need isolation cleaning first.", "infection.isolation_watch"),
        F("Terminal clean checklist", "Step-by-step with sign-off.",
          doc("housekeeping.terminal_clean", "Room", "Precautions", "Steps done", "Products", "Signed off by")),
        F("Supply restock", "Orders from stores.", "stores.requisition"),
        F("Cleaning audit", "QA scoring.",
          doc("housekeeping.audit", "Area", "Items checked", "Score", "Failures", "Re-clean")),
    ]),
    "cssd": ("Every instrument traceable and sterile", [
        F("Instrument set tracking", "Set lifecycle and location.",
          doc("cssd.set_tracking", "Set", "Location", "Last cycle", "Next use", "Missing items")),
        F("Sterilisation cycle log", "Parameters, indicators and release.", "cssd.cycle_record"),
        F("Tray assembly check", "Contents against the preference card.",
          doc("cssd.tray_check", "Tray", "Preference card", "Contents checked", "Missing or damaged", "Assembled by")),
        F("Maintenance schedule", "Steriliser servicing and validation.",
          doc("cssd.maintenance", "Steriliser", "Service due", "Validation due", "Downtime plan")),
        F("Recall and traceability", "Trace affected sets to patients and theatres.",
          doc("cssd.recall", "Load or set", "Reason", "Patients and theatres affected", "Actions")),
        F("Set ready", "Tells theatre a set is ready.", "cssd.set_ready"),
    ]),
    "infection_control": ("Detect, contain, prevent", [
        F("Surveillance", "Patients who may need isolation.", "infection.isolation_watch"),
        F("Cluster check", "Two or more cases on one ward.", "infection.outbreak_check"),
        F("Isolation alert", "Tells the ward to start precautions.", "infection.isolation_alert"),
        F("Isolation compliance audit", "Room-level compliance score.",
          doc("infection_control.isolation_audit", "Ward", "Rooms checked", "Signage", "PPE", "Score", "Feedback")),
        F("Hand hygiene audit", "Observations and rates.", "infection.hand_hygiene_audit"),
        F("Contact tracing", "Exposure map and notifications.",
          doc("infection_control.contact_trace", "Index case", "Exposure window", "Contacts", "Notified", "Follow-up")),
        F("Outbreak note", "Investigation note.", "infection.outbreak_note"),
    ]),
    "biomedical": ("Equipment uptime is patient safety", [
        F("Fault reports", "Faults reported by the wards.", "tasks.worklist"),
        F("Work order", "Maintenance work order. Paperwork only.", "biomed.work_order"),
        F("Preventive maintenance plan", "Due and overdue with downtime windows.", "biomed.ppm_plan"),
        F("Downtime impact", "Which services are affected while a device is down.",
          doc("biomed.downtime_impact", "Device", "Services affected", "Backup devices", "Expected downtime", "Who was told")),
        F("Calibration record", "Certificates and audit trail.",
          doc("biomed.calibration", "Device", "Standard used", "Result", "Certificate", "Next due")),
        F("Replacement planning", "Age and failure-rate based capital suggestions.",
          doc("biomed.replacement", "Device", "Age", "Failures this year", "Support status", "Recommendation")),
    ]),
    "quality": ("Measure, investigate, improve", [
        F("Incident report", "Structured report with severity.", "quality.incident_report"),
        F("Root cause analysis", "Timeline, contributing factors and action plan.", "quality.rca"),
        F("Overdue jobs", "Late jobs by team.", "quality.overdue"),
        F("Accreditation checklist", "Standards mapped to evidence with gaps.",
          doc("quality.accreditation", "Standard", "Evidence", "Gaps", "Owner", "Due")),
        F("Clinical audit", "Criteria-based sampling and scoring.",
          doc("quality.clinical_audit", "Topic", "Criteria", "Sample", "Compliance", "Actions")),
        F("M&M review pack", "Case summaries and discussion points.",
          doc("quality.mm_pack", "Case summary", "Timeline", "Issues", "Discussion points", "Learning")),
        F("Patient feedback themes", "Themes from complaints and surveys.",
          doc("quality.feedback_themes", "Source", "Themes", "Examples", "Actions")),
    ]),
    "ems_dispatcher": ("The fastest right response", [
        F("Call log and priority", "Structured call record with priority.", "ems.call_log"),
        F("Pre-arrival notice to ED", "Brief with vitals and mechanism.", "ems.prealert"),
        F("Mass casualty triage (START)", "Tag one casualty.", "assist.start_triage"),
        F("Handover report", "Pre-hospital to ED handover (ATMIST).",
          doc("ems.atmist", "Age", "Time of incident", "Mechanism", "Injuries", "Signs", "Treatment")),
        F("Inter-hospital transfer", "Transfer request.", "ems.transfer_request"),
        F("Free beds", "Where there is room.", "beds.free"),
    ]),
    "stores": ("Right stock, right place, no waste", [
        F("Requisitions", "Supply requests from the wards.", "tasks.worklist"),
        F("Purchase request", "Reorder draft.", "stores.purchase_request"),
        F("Expiry tracker", "First-expiry-first-out with near-expiry items.",
          doc("stores.expiry", "Location", "Items expiring in 30 days", "Rotation done", "Disposed")),
        F("Par-level check", "Ward stock audit.",
          doc("stores.par_check", "Ward", "Items below par", "Items above par", "Top-up sent")),
        F("Supplier comparison", "Price, lead time and reliability.",
          doc("stores.supplier_compare", "Item", "Suppliers", "Price", "Lead time", "Reliability", "Recommendation")),
        F("Recall", "Batch trace and withdrawal.",
          doc("stores.recall", "Product and batch", "Reason", "Locations", "Withdrawn", "Replacement")),
    ]),
    "food_services": ("The right meal for every diet order", [
        F("Diet orders", "Orders from the dietitians.", "tasks.worklist"),
        F("Menu plan", "Therapeutic and texture-modified menus.",
          doc("food_services.menu", "Diet type", "Texture", "Breakfast", "Lunch", "Dinner", "Snacks")),
        F("Allergy check", "A tray against the patient's restrictions.",
          doc("food_services.allergy_check", "Patient and bed", "Restrictions", "Tray contents", "Conflict?", "Action")),
        F("Waste record", "Plate waste and forecast.",
          doc("food_services.waste", "Meal", "Ward", "Portions returned", "Reasons", "Adjustments")),
        F("Satisfaction themes", "Feedback themes and actions.",
          doc("food_services.feedback", "Source", "Themes", "Actions")),
    ]),

    # ============================== administration
    "admin": ("See everything, govern everything", [
        F("Command centre", "Hospital-wide capacity, flow, staffing and sign-offs.", view="home"),
        F("Staff management", "Directory, accounts and activity.", view="staff"),
        F("Agent governance", "Pause agents and see what each may do.", view="governance"),
        F("Audit explorer", "Every action by people and agents.", view="audit"),
        F("Escalation console", "Bottlenecks sent to you.", view="tasks"),
        F("Front desk fallback", "Register a walk-in when reception is busy.", view="front-desk"),
    ]),
}


# ---------------------------------------------------------------- build: new kits, tool lists, manifests
SECTION_OF_KIND = {"note": "write", "doc": "write", "suggest": "decide", "request": "handoff"}


def _kit(spec: _Spec, f: Feature, dept: str) -> Kit:
    if spec.kind == "note":
        return Kit(spec.name, f.title, dept, f.blurb, "note", spec.headings)
    if spec.kind == "doc":
        return Kit(spec.name, f.title, dept, f.blurb, "doc", spec.headings)
    if spec.kind == "suggest":
        return Kit(spec.name, f.title, dept, f.blurb, "suggest", spec.headings, approver=spec.approver)
    return Kit(spec.name, f.title, dept, f.blurb, "request", to=spec.to)


def _build() -> None:
    from app.calc import calc_rows

    have = {r[0] for r in BESPOKE}
    for row in WATCH_ROWS + calc_rows():
        if row[0] not in have:
            BESPOKE.append(row)
    for role, (_, features) in CATALOGUE.items():
        r = ROLE_BY_NAME[role]
        if r.group == "Doctors" and not any(f.tool == "doctor.diagnosis_compare" for f in features):
            features[:0] = [F(t, b, tool) for t, b, tool in DOCTOR_FEATURES]  # every doctor, first in the list
        for f in features:
            if isinstance(f.target, _Spec):
                dept = f.target.name.split(".")[0]
                k = _kit(f.target, f, dept if dept in DEPARTMENTS else r.dept)
                if k.name in KIT_BY_NAME:
                    raise ValueError(f"Duplicate tool name {k.name}")
                KIT.append(k)
                KIT_BY_NAME[k.name] = k
            if f.tool and (not f.image or f.ai) and role != "admin" and f.tool not in r.tools:
                r.tools.append(f.tool)


_build()


SECTION_OVERRIDE = {"doctor.diagnosis_compare": "decide", "ed.start_pathway": "handoff", "reception.queue": "handoff", "beds.transfer_request": "handoff"}


def _section(tool: str | None, view: str | None) -> str:
    if view or tool is None:
        return "watch"
    if tool in SECTION_OVERRIDE:
        return SECTION_OVERRIDE[tool]
    if tool in KIT_BY_NAME:
        return SECTION_OF_KIND[KIT_BY_NAME[tool].kind]
    from app.calc import CALC_BY_NAME

    if tool in CALC_BY_NAME:
        return "decide"
    tier = next((row[4] for row in BESPOKE if row[0] == tool), "T0")
    return "decide" if tier == "T2" else "watch" if tier == "T0" else "write"


def assistant_manifest(role: str) -> dict:
    """What the role's assistant does, for the web app. Image features with no usable model are marked unavailable."""
    from app.calc import CALC_BY_NAME

    mission, features = CATALOGUE.get(role, (ROLE_BY_NAME[role].summary if role in ROLE_BY_NAME else "", []))
    out = []
    for i, f in enumerate(features):
        item = {"id": f"{role}.{i}", "title": f.title, "blurb": f.blurb, "tool": f.tool, "view": f.view,
                "section": "decide" if f.image else _section(f.tool, f.view), "frontier": f.frontier}
        if f.image:
            item["image_ai"] = f.ai.split(",") if f.ai else None
            item["unavailable"] = not f.ai
        if f.tool in ("doctor.diagnosis_compare", "doctor.prescription_compare"):
            item["special"] = "diagnosis" if f.tool == "doctor.diagnosis_compare" else "prescription"
        if f.tool in KIT_BY_NAME:  # paperwork: a step-by-step form instead of one text box (app/forms.py)
            from app.forms import steps_for

            k = KIT_BY_NAME[f.tool]
            item["steps"] = steps_for(k)
            item["kit_kind"] = k.kind
            item["needs_patient"] = k.kind in ("note", "suggest")
        if f.tool in CALC_BY_NAME:
            c = CALC_BY_NAME[f.tool]
            item["form"] = c.form()
            item["basis"] = c.basis
        out.append(item)
    return {"mission": mission, "features": out, "unavailable_image_features": sum(1 for f in features if f.image and not f.ai)}


def _check_roles() -> None:
    missing = {r.role for r in ROLES} - set(CATALOGUE)
    if missing:
        raise ValueError(f"No assistant for {sorted(missing)}")


_check_roles()
