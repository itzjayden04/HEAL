"""Step-by-step forms for the paperwork tools (app/kit.py).

Hospital work is procedural: the steps of a pressure-area check or a porter request are known in advance. So each
paperwork tool gets a form whose steps are its headings, and each step gets the control that fits it (a pick, a set of
ticks, a number with its unit, a time) instead of one free-text box. The finished answers are written into the
document word for word. No language model is needed to fill them in, and none is used when answers are given.

A step is written as `"heading": "spec"`. Specs:
    c:A|B|C        pick one              m:A|B|C      pick any (ticks)
    x:A|B|C        checklist: every item should be ticked, the document lists any that weren't
    yn             yes or no             yn:A|B|C     pick one, shown as a short row of buttons
    n:unit         a number with a unit  n:unit:lo-hi  with a range
    s:0-10         a score on a scale    time / date  a clock time / a date
    t              a short line          l            a few lines;  l:a|b|c  a few lines with tap-to-add phrases
    v             a set of vital signs (pulse, BP, breathing, SpO2, temperature), each its own number
    ns:unit:A|B   several numbers side by side, e.g. "ns:cm:Length|Width|Depth" or "ns::1 min|5 min|10 min"
    r             a list you build line by line;  r:a|b|c  with tap-to-add suggestions
Add `@key` to fill a step from the record once the patient is picked: allergies, complaint, vitals, weight, now, today,
ward, bed, patient. Add `?` at the start to make a step optional. Headings with no spec get a sensible default.

Follow-up questions: end a spec with ` if Heading=Value` (or `!=`) to show it only when that earlier step was answered
that way (for ticks, when that item is ticked). A key starting with `+` is a follow-up step that isn't one of the
document's headings; it sits right after the step before it.

Pick-one and tick-any steps also take a typed "Other" answer. Checklist items left unticked can carry a reason
(answers["<step>__why"] = {item: reason}), and the document says why each one wasn't done.
"""

from __future__ import annotations

import re

from app.hospital import KIT_BY_NAME, Kit

ALLERGY = "m:No known allergies|Penicillin|Cephalosporin|NSAID|Sulfa|Codeine or opioid|Latex|Iodine contrast|Egg|Peanut@allergies"
PRIORITY = ("routine", "urgent", "stat")
SITE = "m:Sacrum|Heels|Hips|Elbows|Back of head|Ears|Spine|Device sites"
WARDS = "c:ED Resus|ED Cubicles|Ward 3A|Ward 3B|ICU|Isolation|Labour ward|Paediatric ward|Theatre|Recovery|Radiology|Dialysis|Outpatients|Pharmacy|Lab|Discharge lounge"

SPECS: dict[str, dict[str, str]] = {
    # ------------------------------------------------------------ requests (fields, not headings)
    "porter.request": {"What to move": "c:Patient|Specimen|Equipment|Medicines|Notes or films|Blood products",
                       "How": "c:Walking|Wheelchair|Trolley|In bed|Carry", "From": WARDS + "@ward", "To": WARDS,
                       "Needs on the way": "?m:Oxygen|Nurse escort|Monitor|Infusion running|Isolation precautions|Fall risk",
                       "+Oxygen flow": "n:L/min:1-15 if Needs on the way=Oxygen"},
    "housekeeping.request": {"Area": "c:Bed space|Side room|Bay|Bathroom|Corridor|Theatre|Clinic room", "Where": "t@bed",
                             "Type": "c:Discharge clean|Spill|Terminal clean (isolation)|Routine clean|Body fluid spill|Broken glass",
                             "Precautions": "?m:Contact|Droplet|Airborne|C. difficile (sporicidal)|None"},
    "biomed.fault_report": {"Device": "c:Infusion pump|Patient monitor|Ventilator|Defibrillator|Suction|ECG machine|Bed or mattress|Syringe driver|Other",
                            "Asset number": "?t", "Fault": "m:Won't power on|Alarm fault|Inaccurate reading|Damaged|Battery|Error code shown|Leaking|Other",
                            "+Error code": "t if Fault=Error code shown",
                            "Taken out of use and labelled?": "yn", "+Why it is still in use": "c:No spare device|Patient depends on it|Fault is intermittent if Taken out of use and labelled?=No",
                            "Location": WARDS + "@ward"},
    "stores.requisition": {"Item": "c:Gloves|Syringes|Cannulas|Dressings|IV giving sets|Masks|Gowns|Linen|Catheters|Other",
                           "+Which item": "t if Item=Other", "Size or type": "?t", "Quantity": "n:boxes:1-200", "Needed by": "c:Today|Tomorrow|This week"},
    "dietetics.referral": {"Reason": "m:Weight loss|Poor intake|Swallowing problem|Tube feeding|Diabetes|Renal diet|Wound healing|Allergy diet",
                           "MUST score": "?n::0-6", "Currently on": "c:Normal diet|Soft diet|Puree|Fluids only|Nil by mouth|Tube feed"},
    "physio.referral": {"Reason": "m:Mobility assessment|Post-op mobilisation|Chest physio|Falls|Post fracture|Stroke rehab|Discharge planning",
                        "Weight-bearing": "c:Full|Partial|Toe-touch|Non weight-bearing|Not applicable",
                        "Current mobility": "c:Independent|With aid|Assistance of one|Assistance of two|Bedbound"},
    "socialwork.referral": {"Reason": "m:Financial help|Unsafe discharge home|Carer stress|Placement|Safeguarding concern|Homeless|Family conflict",
                            "Lives": "c:Alone|With family|Care home|No fixed address", "Urgency for discharge": "c:Today|This week|Not yet planned"},
    "bed.admission_request": {"Specialty": "c:Medicine|Surgery|Orthopaedics|Paediatrics|Obstetrics|ICU|HDU|Psychiatry",
                              "Bed type": "c:General|Side room (isolation)|Monitored|ICU|Paediatric|Maternity",
                              "Isolation": "?m:Contact|Droplet|Airborne|None", "Working diagnosis": "t@complaint"},
    "ed.consult_request": {"Specialty": "c:Medicine|Surgery|Orthopaedics|Cardiology|Neurology|O&G|Paediatrics|ICU|Psychiatry",
                           "Question": "c:Please review and advise|Please accept for admission|Please review for theatre|Please review imaging",
                           "Working diagnosis": "t@complaint", "Latest vitals": "?v@vitals", "Done so far": "?m:Bloods sent|ECG|Imaging done|Analgesia|Antibiotics|Fluids"},
    "surgery.book_theatre": {"Procedure": "t", "Side": "c:Left|Right|Bilateral|Not applicable", "Urgency (NCEPOD)": "c:Immediate|Urgent (hours)|Expedited (days)|Elective",
                             "Expected duration": "n:min:15-600", "Anaesthesia": "c:General|Spinal|Regional block|Local|Sedation",
                             "Ready?": "?x:Consent signed|Site marked|Fasted|Group and save|Anaesthetic review"},
    "ortho.cast_request": {"Limb": "c:Wrist|Forearm|Elbow|Ankle|Foot|Knee|Thumb|Finger", "Side": "c:Left|Right",
                           "Type": "c:Backslab|Full cast|Futura splint|Walking boot|Collar and cuff|Buddy strapping", "Weight-bearing": "?c:Full|Partial|None"},
    "midwife.call_doctor": {"Reason": "c:Pathological CTG|Delay in labour|Bleeding|Raised BP|Fever|Meconium|Retained placenta|Perineal repair",
                            "+CTG features": "m:Baseline over 160|Baseline under 110|Reduced variability|Late decelerations|Prolonged deceleration if Reason=Pathological CTG",
                            "Gestation": "?n:weeks:20-44", "Cervix": "?n:cm:0-10", "Observations": "?v@vitals", "How soon": "c:Now (emergency)|Within 15 min|Within the hour"},
    "icu.call_intensivist": {"Reason": "m:Low blood pressure|Low oxygen|Rising oxygen need|Reduced consciousness|Arrhythmia|New fever|Low urine output",
                             "MAP": "?n:mmHg", "SpO2": "?n:%", "Observations": "?v@vitals", "How soon": "c:Now|Within 15 min|On next round"},
    "ot.instrument_request": {"Set": "c:Major laparotomy|Minor ops|Orthopaedic basic|Hip|Knee|Caesarean|Laparoscopy|ENT|Eye",
                              "Theatre": "c:Theatre 1|Theatre 2|Theatre 3|Theatre 4|Day surgery", "Needed by": "time"},
    "opd.book_followup": {"Clinic": "c:Medical|Surgical|Orthopaedic|Diabetes|Antenatal|Paediatric|Psychiatry|Wound",
                          "When": "c:1 week|2 weeks|4 weeks|6 weeks|3 months|6 months", "Before the visit": "?m:Bloods|X-ray|ECG|Urine test|Ultrasound"},
    "dialysis.book_session": {"Session": "c:Haemodialysis|Peritoneal dialysis review|SLED", "Day": "c:Today|Tomorrow|Next scheduled day",
                              "Access": "c:Fistula|Graft|Tunnelled line|Temporary line"},
    "dialysis.call_nephrology": {"Reason": "m:High potassium|Fluid overload|Access problem|Low blood pressure on dialysis|Fever on line|Missed sessions",
                                 "Potassium": "?n:mmol/L", "How soon": "c:Now|Today|Next clinic"},
    "radiography.images_ready": {"Study": "c:Chest X-ray|Abdominal X-ray|Limb X-ray|Spine X-ray|CT head|CT chest|CT abdomen|Ultrasound|MRI",
                                 "Quality": "c:Diagnostic|Limited (patient factors)|Repeat advised", "Urgent read?": "yn"},
    "radiology.critical_alert": {"Finding": "c:Pneumothorax|Intracranial bleed|Free air|Aortic dissection|Pulmonary embolism|Misplaced tube or line|Fracture with vascular risk",
                                 "Study": "t", "Told to": "c:Requesting doctor|On-call doctor|Ward nurse in charge", "Read-back done?": "yn",
                                 "+Next step": "c:Call again in 5 minutes|Escalated to consultant|Paged on-call team if Read-back done?=No"},
    "lab.critical_call": {"Test": "c:Potassium|Sodium|Glucose|Haemoglobin|Platelets|Troponin|Lactate|INR|Blood culture positive",
                          "Value": "t", "Called to": "c:Requesting doctor|On-call doctor|Ward nurse in charge", "Read-back done?": "yn",
                          "+Next step": "c:Call again in 5 minutes|Escalated to consultant|Paged on-call team if Read-back done?=No"},
    "lab.recollect": {"Sample": "c:Blood (EDTA)|Blood (serum)|Coag|Blood culture|Urine|Swab|CSF",
                      "Reason": "c:Haemolysed|Clotted|Unlabelled or mislabelled|Insufficient|Wrong tube|Leaked|Too old"},
    "bloodbank.reaction_report": {"Symptoms": "m:Fever|Rigors|Rash or itch|Breathlessness|Low blood pressure|Back pain|Dark urine",
                                  "Product": "c:Red cells|Platelets|Plasma|Cryoprecipitate", "Unit number": "t",
                                  "Transfusion stopped?": "yn", "+Why it continues": "c:Mild reaction, doctor reviewed|Doctor told to continue if Transfusion stopped?=No",
                                  "Observations now": "?v@vitals", "Started at": "time"},
    "occtherapy.equipment_request": {"Equipment": "m:Shower chair|Toilet frame|Raised toilet seat|Walking frame|Grab rails|Bed rails|Wheelchair|Commode",
                                     "Needed by": "c:Before discharge|Within a week|Not urgent"},
    "dietetics.diet_order": {"Diet": "c:Normal|Diabetic|Renal|Low salt|Soft|Minced and moist|Puree|Clear fluids|Nil by mouth",
                             "Allergies": ALLERGY, "Supplements": "?m:Oral nutrition supplement|Thickened fluids|Snacks between meals"},
    "beds.transfer_request": {"From": WARDS + "@ward", "To": WARDS, "Reason": "c:Step down|Step up|Specialty bed|Isolation|Closer to home|Capacity",
                              "Escort": "c:None|Nurse|Nurse and doctor"},
    "cssd.set_ready": {"Set": "t", "Theatre or ward": WARDS, "Cycle number": "?t"},
    "infection.isolation_alert": {"Organism or signal": "c:MRSA|C. difficile|CRE or CPE|VRE|TB (suspected)|Influenza|COVID-19|Norovirus|Diarrhoea and vomiting",
                                  "Precautions": "m:Contact|Droplet|Airborne|Sporicidal cleaning", "Side room available?": "yn",
                                  "+Plan without a side room": "c:Cohort in a bay|Move to isolation ward|Bay with precautions|Ask infection control if Side room available?=No"},
    "ems.prealert": {"Category": "c:Trauma|Stroke|STEMI|Cardiac arrest|Sepsis|Obstetric|Paediatric|Medical",
                     "ETA": "n:min:1-120", "Age": "n:years:0-120", "Sex": "c:Male|Female",
                     "Vitals en route": "?v", "Team needed": "m:Resus team|Trauma team|Stroke team|Cath lab|Obstetrics|Paediatrics"},
    "dialysis.missed_followup": {"Sessions missed": "n::1-10", "Reason given": "c:Transport|Unwell|Forgot|Cost|Not known",
                                 "Action": "m:Phone patient|Arrange transport|Inform renal doctor|Social work referral"},
    "pathology.frozen_section": {"Specimen": "t", "Theatre": "c:Theatre 1|Theatre 2|Theatre 3|Theatre 4", "Question": "c:Margin clear?|Malignant?|Lymph node involved?|Identify tissue",
                                 "Expected time": "time"},
    "reception.complaint": {"About": "c:Waiting time|Staff attitude|Care received|Billing|Facilities|Lost property|Food",
                            "Raised by": "c:Patient|Family member|Visitor", "Wants": "m:Apology|Explanation|Call back|Meeting|Formal investigation",
                            "Contact by": "c:Phone|Email|Letter|In person"},
    "beds.escalate": {"Bottleneck": "c:ED boarding|No ward beds|Delayed discharges|Porter delay|Cleaning delay|ICU full|Staff shortage",
                      "Patients affected": "n::1-100", "Escalation level": "c:Level 1 (ward)|Level 2 (site)|Level 3 (hospital)|Level 4 (external)"},

    # ------------------------------------------------------------ doctors
    "medicine.clerking": {"Presenting complaint": "t@complaint",
                          "History of presenting complaint": "l:Onset sudden|Gradual onset|Worse on exertion|Associated fever|Associated vomiting|No similar episodes before",
                          "Past history": "m:None|Hypertension|Diabetes|Ischaemic heart disease|Heart failure|Asthma or COPD|Chronic kidney disease|Stroke|Cancer",
                          "Drug history and allergies": ALLERGY,
                          "Examination": "m:Alert and orientated|Chest clear|Crackles|Wheeze|Heart sounds normal|Murmur|Abdomen soft|Tender abdomen|Calves soft|Oedema",
                          "+Observations": "v@vitals", "Impression": "t", "Plan": "m:Bloods|ECG|Chest X-ray|IV fluids|Antibiotics|Analgesia|VTE prophylaxis|Admit|Review in the morning"},
    "medicine.ward_round": {"Subjective": "c:Better|Same|Worse|Not able to say", "Objective": "v@vitals",
                            "Assessment": "c:Improving|Stable|Deteriorating", "+What is worse": "m:Breathing|Blood pressure|Fever|Confusion|Pain|Kidney function|Bleeding if Assessment=Deteriorating", "Plan": "m:Continue current plan|Repeat bloods|Step down antibiotics|Stop IV fluids|Mobilise|Physio|Plan discharge|Escalate"},
    "medicine.consult_reply": {"Question asked": "t", "Findings": "l", "Opinion": "t",
                               "Recommendations": "m:Continue current management|Start treatment as below|Further tests|Will take over care|Happy to see in clinic|Re-refer if worse"},
    "clinical.referral_letter": {"Reason for referral": "t@complaint", "Summary": "l", "Current medicines": "r",
                                 "Question for the receiving team": "c:Please assess and advise|Please take over care|Please see in clinic|Please consider for procedure"},
    "lab.suggest_order": {"Tests": "m:Full blood count|Urea and electrolytes|Liver function|CRP|Blood cultures|Lactate|Troponin|Coagulation|Group and save|Blood gas|HbA1c|Urine dipstick",
                          "Reason": "t@complaint"},
    "bloodbank.suggest_transfusion": {"Product and units": "c:Red cells 1 unit|Red cells 2 units|Platelets 1 pool|FFP 4 units|Cryoprecipitate 2 pools",
                                      "Indication": "c:Symptomatic anaemia|Hb below 70|Active bleeding|Platelets below 10|Before procedure|Massive transfusion",
                                      "Latest haemoglobin or platelets": "ns::Hb (g/L)|Platelets (×10⁹/L)", "Consent": "c:Consent taken|Patient lacks capacity, best interests|Emergency"},
    "surgery.preop_checklist": {"Consent": "c:Signed|Not yet", "+Who will consent": "c:Operating surgeon|Registrar|Patient lacks capacity, best interests if Consent=Not yet", "Fasting": "c:Fasted from midnight|Fasted 6 h food, 2 h clear|Not fasted",
                                "Bloods and group and save": "m:FBC|U&E|Coagulation|Group and save|Crossmatch", "Imaging": "c:Available|Not needed|Outstanding",
                                "Anaesthetic review": "c:Done|Booked|Not needed", "Site marking": "c:Marked|Not applicable|Not yet",
                                "Outstanding items": "?r:Bloods|Group and save|ECG|Chest X-ray|Consent|Site marking|Anaesthetic review"},
    "surgery.op_note": {"Procedure": "t", "Surgeons": "t", "Anaesthesia": "c:General|Spinal|Regional block|Local|Sedation",
                        "Findings": "l", "Steps": "r:Prepped and draped|Time out done|Incision|Haemostasis|Washout|Drain placed|Closure in layers", "Closure": "c:Sutures|Staples|Glue|Steri-strips|Left open",
                        "Estimated blood loss": "n:mL:0-10000", "Post-op instructions": "m:Routine observations|Analgesia as charted|VTE prophylaxis|Eat and drink as tolerated|Nil by mouth|Drain care|Review tomorrow"},
    "surgery.consent_summary": {"Procedure": "t", "Why it is needed": "t",
                                "Risks discussed": "m:Bleeding|Infection|Pain|Scarring|Blood clots|Damage to nearby structures|Anaesthetic risks|Need for further surgery|Death (rare)",
                                "Alternatives": "m:No treatment|Medicines|Watch and wait|Other procedure", "Questions answered": "yn"},
    "surgery.suggest_postop_orders": {"Observations": "c:Hourly for 4 h then 4-hourly|4-hourly|Continuous monitoring", "Analgesia": "m:Paracetamol regular|NSAID if no contraindication|Opioid PRN|PCA|Epidural",
                                      "Fluids and diet": "c:Free fluids and diet|Clear fluids|IV fluids, nil by mouth", "Thromboprophylaxis": "c:Enoxaparin and stockings|Stockings only|None (contraindicated)",
                                      "Drains and wounds": "m:Drain in situ|Dressing intact|Check wound daily|Remove drain day 1", "Review": "c:Evening review|Morning ward round|Call if concerns"},
    "ortho.fracture_note": {"Mechanism of injury": "c:Fall from standing|Fall from height|Road traffic|Sports|Direct blow|Twisting", "Examination": "m:Swelling|Deformity|Tender|Skin intact|Open wound",
                            "Neurovascular status": "c:Intact|Reduced sensation|Reduced pulse|Not assessed",
                            "+Escalated to": "c:Orthopaedic registrar|Vascular team|Theatre now if Neurovascular status=Reduced pulse", "Imaging": "c:X-ray done|CT done|Awaited",
                            "Classification": "t", "Plan": "m:Backslab|Cast|Manipulation|Theatre|Physio|Fracture clinic 1 week|Analgesia"},
    "obgyn.antenatal_note": {"Gestation": "n:weeks:4-44", "Symptoms": "m:None|Reduced fetal movements|Bleeding|Headache|Visual changes|Abdominal pain|Leaking fluid|Swelling",
                             "BP and urine": "v@vitals", "+Urine protein": "c:Negative|Trace|1+|2+|3+", "Fundal height": "n:cm:10-45", "Fetal heart": "n:bpm:80-200",
                             "Plan": "m:Routine care|Repeat BP|Growth scan|Bloods|Admit for monitoring|Next visit 2 weeks|Next visit 4 weeks"},
    "obgyn.labour_review": {"Progress": "c:Progressing well|Slow progress|Arrest of labour|Fully dilated", "CTG": "c:Normal|Suspicious|Pathological",
                            "+CTG features": "m:Baseline over 160|Baseline under 110|Reduced variability|Late decelerations|Prolonged deceleration if CTG!=Normal",
                            "Maternal observations": "v@vitals", "Plan": "m:Continue|Augment with oxytocin|Fetal blood sample|Assisted delivery|Caesarean section|Review in 2 h"},
    "obgyn.delivery_note": {"Mode of delivery": "c:Spontaneous vaginal|Ventouse|Forceps|Emergency caesarean|Elective caesarean", "Time and sex of baby": "t",
                            "Apgar": "ns::1 min|5 min|10 min", "Blood loss": "n:mL:0-5000", "Perineum": "c:Intact|First degree|Second degree|Third degree|Fourth degree|Episiotomy",
                            "Third stage": "c:Active, complete|Physiological, complete|Manual removal"},
    "obgyn.suggest_management": {"Situation": "c:Pre-eclampsia|Preterm labour|Reduced fetal movements|Antepartum haemorrhage|Gestational diabetes|Prolonged rupture of membranes",
                                 "Options": "m:Expectant management|Induction of labour|Caesarean section|Steroids|Magnesium sulphate|Antibiotics|Admit",
                                 "Recommended plan": "t", "Monitoring": "m:CTG|BP 4-hourly|Bloods|Fluid balance|Growth scan"},
    "paeds.clerking": {"Presenting complaint": "t@complaint", "History": "l:Fever|Cough|Poor feeding|Vomiting|Diarrhoea|Rash|Less wet nappies",
                       "Birth history": "c:Term, normal delivery|Term, caesarean|Preterm|Not known", "Immunisations": "c:Up to date|Incomplete|Not known",
                       "Growth and development": "c:Normal|Concerns", "Examination": "m:Alert|Irritable|Lethargic|Chest clear|Recession|Rash|Dehydrated",
                       "+Observations": "v@vitals", "+Weight": "n:kg@weight",
                       "Impression": "t", "Plan": "m:Observations|Bloods|Fluids|Antibiotics|Admit|Discharge with advice"},
    "paeds.parent_letter": {"What we found": "t", "What we are doing": "t", "What to watch for at home": "m:Fever over 38.5|Not drinking|Fewer wet nappies|Breathing fast|Rash that doesn't fade|Very sleepy",
                            "When to come back": "c:If any warning sign|In 24 hours|In 48 hours|For clinic follow-up"},
    "icu.daily_review": {"Airway and ventilation": "c:Self-ventilating|Oxygen|Non-invasive ventilation|Intubated and ventilated|Tracheostomy",
                         "Circulation": "c:No support|Fluids only|Low-dose vasopressor|High-dose vasopressor", "Renal and fluids": "c:Passing urine|Oliguric|On CRRT",
                         "Neurology and sedation": "c:Awake|Sedated, RASS 0 to -2|Deeply sedated", "Infection": "m:None|On antibiotics|Cultures pending|New fever",
                         "Lines and tubes": "m:Central line|Arterial line|Urinary catheter|NG tube|Chest drain", "Plan": "m:Wean ventilation|Wean vasopressor|Sedation hold|Feed|Mobilise|Step down"},
    "icu.family_update": {"Who was present": "m:Spouse|Child|Parent|Sibling|Other family", "What was explained": "l", "Questions": "?l",
                          "Next update": "c:Tomorrow|In 2 days|If anything changes"},
    "icu.stepdown_handover": {"ICU course": "l", "Current state": "c:Stable|Improving", "Ongoing treatment": "m:Antibiotics|Oxygen|Physio|Feeding|Anticoagulation",
                              "What to watch": "m:Oxygen need|Urine output|Fever|Confusion|Bleeding", "Escalation plan": "c:Full escalation|Ward-based care only|Not for resuscitation"},
    "icu.bundle_check": {"Central line (day, site, needed?)": "c:No central line|Still needed|Can be removed", "Urinary catheter (day, needed?)": "c:No catheter|Still needed|Can be removed",
                         "Ventilator bundle": "x:Head up 30°|Sedation hold done|Mouth care|Cuff pressure checked|Subglottic suction",
                         "Pressure areas": "c:Intact|Redness|Pressure injury", "Actions": "?m:Remove line|Remove catheter|Reposition|Tissue viability referral"},
    "anaesthesia.preop_assessment": {"Procedure": "t", "ASA grade (as stated)": "c:ASA I|ASA II|ASA III|ASA IV|ASA V",
                                     "Airway": "m:Mallampati 1-2|Mallampati 3-4|Limited mouth opening|Limited neck movement|Previous difficult airway|Loose teeth",
                                     "Comorbidities": "m:None|Hypertension|Diabetes|Asthma|Heart disease|Obesity|Sleep apnoea|Kidney disease", "Medicines and allergies": ALLERGY,
                                     "Fasting": "c:Fasted|Not fasted", "Concerns": "?l"},
    "anaesthesia.suggest_plan": {"Technique": "c:General anaesthesia|Spinal|Epidural|Regional block|Sedation", "Airway plan": "c:Supraglottic airway|Endotracheal tube|Rapid sequence induction|Awake fibreoptic",
                                 "Analgesia": "m:Paracetamol|NSAID|Opioid|Regional block|Wound infiltration", "Post-op destination": "c:Ward|HDU|ICU|Day surgery",
                                 "Risks to discuss": "m:Sore throat|Nausea|Dental damage|Awareness|Allergy|Nerve damage"},
    "anaesthesia.pain_round": {"Pain scores": "s:0-10", "+Pain on movement": "s:0-10", "Current analgesia": "m:Paracetamol|NSAID|Oral opioid|PCA|Epidural|Nerve block",
                               "Side effects": "m:None|Nausea|Itch|Drowsy|Low blood pressure|Numb legs", "Plan": "m:Continue|Increase|Step down to oral|Stop epidural|Antiemetic"},
    "psych.mental_state": {"Appearance and behaviour": "m:Well kempt|Unkempt|Calm|Agitated|Poor eye contact|Psychomotor slowing",
                           "Speech": "c:Normal|Pressured|Slow|Poverty of speech", "Mood and affect": "c:Euthymic|Low|Elevated|Anxious|Irritable|Flat",
                           "Thought form and content": "m:Logical|Tangential|Flight of ideas|Delusions|Suicidal thoughts|Thoughts of harm to others",
                           "+About the suicidal thoughts": "m:Passive wish to die|Active thoughts|Has a plan|Has intent|Recent attempt|Access to means if Thought form and content=Suicidal thoughts",
                           "Perception": "c:No abnormal perceptions|Auditory hallucinations|Visual hallucinations", "Cognition": "c:Orientated|Disorientated|Not assessed",
                           "Insight and judgement": "c:Good|Partial|Poor"},
    "psych.risk_assessment": {"Risk to self": "c:Low|Moderate|High", "Risk to others": "c:Low|Moderate|High",
                              "Protective factors": "m:Family support|Engaged with services|Future plans|Religious beliefs|Children at home",
                              "Suggested level": "c:Routine follow-up|Intermittent observation|Close observation|1:1 observation",
                              "Management": "m:Safety plan|Remove means|Crisis team|Admit|Medication review"},
    "opd.clinic_note": {"Reason for visit": "t@complaint", "Progress since last visit": "c:Better|Same|Worse|First visit",
                        "Examination": "v@vitals", "+Examination findings": "?l", "Results reviewed": "?m:Bloods|Imaging|ECG|Urine", "Plan": "m:Continue treatment|Change medicine|Order tests|Refer|Discharge from clinic",
                        "Follow-up": "c:2 weeks|4 weeks|3 months|6 months|Not needed"},
    "opd.medical_certificate": {"Patient": "t@patient", "Fit for work from": "date", "Days of leave": "n:days:1-60", "Remarks": "?c:Light duties only|No driving|Unfit for any work"},

    # ------------------------------------------------------------ nursing and midwifery
    "midwife.partogram_entry": {"Time": "time@now", "Cervical dilatation": "n:cm:0-10", "Contractions": "c:1-2 in 10 min|3 in 10 min|4 in 10 min|5 or more in 10 min",
                                "Fetal heart": "n:bpm:80-200", "Maternal observations": "v@vitals", "Liquor": "c:Intact membranes|Clear|Meconium stained|Blood stained|Absent"},
    "midwife.postnatal_check": {"Mother": "m:Uterus well contracted|Lochia normal|Perineum healing|Passing urine|BP normal|Mood good",
                                "Baby": "m:Feeding well|Passed urine|Passed meconium|Jaundice|Temperature normal|Cord clean",
                                "Feeding": "c:Breastfeeding|Formula|Mixed", "Concerns": "?l", "Plan": "m:Routine care|Discharge home|Midwife visit|Doctor review"},
    "dialysis.session_note": {"Pre-weight and post-weight": "ns:kg:Pre|Post@weight", "Fluid removed": "n:L:0-6", "Access": "c:Fistula|Graft|Tunnelled line|Temporary line",
                              "Blood pressure trend": "c:Stable|Dropped during session|High throughout", "Complications": "m:None|Cramps|Hypotension|Clotted circuit|Access bleed",
                              "Next session": "c:As scheduled|Extra session needed"},
    "ward.fall_risk": {"History of falls": "c:None|One in last year|More than one", "Mobility": "c:Independent|With aid|Needs help|Bedbound",
                       "Medicines that raise risk": "m:None|Sedatives|Antihypertensives|Diuretics|Opioids|Insulin", "Cognition": "c:Alert|Confused|Dementia",
                       "Risk level (as assessed by nurse)": "c:Low|Medium|High", "Precautions": "m:Call bell in reach|Bed low|Non-slip socks|Bed alarm|Frequent checks|Walking aid nearby"},
    "ward.pressure_check": {"Areas checked": SITE, "Findings": "c:All intact|Blanching redness|Category 1|Category 2|Category 3|Category 4|Unstageable",
                            "Repositioning": "c:2-hourly|3-hourly|4-hourly|Repositions self", "Plan": "m:Pressure-relieving mattress|Heel offloading|Barrier cream|Dietitian referral|Tissue viability referral"},
    "ward.care_plan": {"Assessment": "t", "Nursing diagnoses": "m:Pain|Risk of falls|Risk of pressure injury|Poor nutrition|Infection risk|Anxiety|Impaired mobility",
                       "Goals": "m:Pain under 4|No falls|Skin intact|Eating 75% of meals|Mobilise with aid|Safe discharge", "Interventions": "r:Reposition 2-hourly|Pain score every round|Encourage fluids|Mobilise with aid|Food chart|Call bell in reach", "Evaluation": "c:Goals met|Partly met|Not met"},
    "ward.wound_record": {"Site": "t", "Size (L × W × D cm)": "ns:cm:Length|Width|Depth", "Wound bed": "c:Granulating|Sloughy|Necrotic|Epithelialising", "Exudate": "c:None|Low|Moderate|High",
                          "Edges and skin": "m:Healthy|Macerated|Red|Undermined", "Stage or category": "c:Surgical|Category 1|Category 2|Category 3|Category 4|Unstageable",
                          "Dressing": "c:Foam|Hydrocolloid|Alginate|Silver|Negative pressure|Simple dry dressing", "Next review": "c:Daily|Every 2 days|Every 3 days|Weekly"},
    "ward.family_log": {"Who": "m:Spouse|Child|Parent|Sibling|Friend", "What was said": "l", "Concerns raised": "?l", "Follow-up": "c:None needed|Doctor to call|Meeting arranged"},
    "icu.vent_checklist": {"Mode and settings": "c:Volume control|Pressure control|SIMV|Pressure support|CPAP",
                           "+Settings": "ns::FiO2 (%)|PEEP (cmH2O)|Tidal volume (mL)|Rate (/min)", "Alarms set": "yn", "Circuit change due": "c:Not due|Due today|Overdue", "Humidification": "c:Heated humidifier|HME filter",
                           "Cuff pressure": "n:cmH2O:10-40", "Suction": "c:Not needed|Clear secretions|Thick secretions|Blood stained"},
    "ot.safety_checklist": {"Sign in": "x:Identity confirmed|Site marked|Consent|Anaesthesia safety check|Allergies known|Airway risk assessed|Blood loss risk assessed",
                            "Time out": "x:Team introduced|Procedure and site confirmed|Antibiotics given|Imaging displayed|Critical steps discussed",
                            "Sign out": "x:Procedure recorded|Counts correct|Specimens labelled|Equipment problems noted|Recovery plan agreed"},
    "ot.recovery_handover": {"Procedure": "t", "Anaesthesia": "c:General|Spinal|Regional block|Sedation", "+Observations": "v@vitals", "Intra-op events": "?l",
                             "Drains and lines": "m:None|Drain|Urinary catheter|Arterial line|Epidural", "Analgesia given": "m:Paracetamol|NSAID|Opioid|Local anaesthetic",
                             "Instructions": "m:Routine observations|Oxygen|Keep nil by mouth|Eat and drink|Check drain|Call surgeon if bleeding"},
    "ot.count_sheet": {"Initial count": "x:Swabs|Needles|Instruments|Blades", "Additions": "?t", "Closing count": "x:Swabs|Needles|Instruments|Blades",
                       "Discrepancies": "c:None|Item missing|Item found", "Action taken": "m:Search|X-ray|Incident report|Surgeon informed if Discrepancies!=None"},

    # ------------------------------------------------------------ diagnostics, pharmacy and allied health
    "radiography.safety_screen": {"Pregnancy status": "c:Not pregnant|Pregnant|Not applicable|Unknown", "Implants and devices": "m:None|Pacemaker|Metal implant|Cochlear implant|Insulin pump",
                                  "Contrast allergy": "c:No|Yes", "+Device details": "t if Implants and devices!=None",
                                  "Kidney function": "c:eGFR over 30|eGFR under 30|Not known", "Cleared to scan?": "yn",
                                  "+Why not cleared": "m:Pregnant|Device not scan-safe|Contrast allergy|Kidney function|Needs radiologist review if Cleared to scan?=No"},
    "lab.result_entry": {"Test": "t", "Result": "t", "Reference range": "t", "Flag": "c:Normal|Low|High|Critical", "Comment": "?t"},
    "pathology.result_comment": {"Result": "t", "Interpretation": "t", "Suggested next step": "c:Repeat test|Further tests|Clinical correlation|No action"},
    "bloodbank.issue_record": {"Product": "c:Red cells|Platelets|Plasma|Cryoprecipitate", "Unit numbers": "r", "Group check": "c:Checked and compatible|Emergency O negative",
                               "Issued to": "t", "Time": "time@now"},
    "pharmacy.med_reconciliation": {"Home medicines": "r", "Charted now": "r", "Differences": "m:None|Omitted|Dose differs|New medicine|Stopped on purpose",
                                    "Questions for the doctor": "?l"},
    "pharmacy.counselling": {"Your medicines": "r", "How to take them": "m:With food|On an empty stomach|At bedtime|Complete the course|Don't crush",
                             "Side effects to watch": "m:Stomach upset|Drowsiness|Rash|Bleeding|Dizziness", "When to get help": "m:Rash or swelling|Breathing problems|Bleeding|Feeling much worse"},
    "physio.assessment": {"Referral reason": "t", "Subjective": "l", "Objective": "m:Full range of movement|Reduced range|Weakness|Poor balance|Reduced chest expansion",
                          "Problems": "m:Pain|Reduced mobility|Falls risk|Sputum retention|Deconditioning", "Goals": "m:Walk independently|Stairs|Clear chest|Return home",
                          "Plan": "m:Daily physio|Walking aid|Exercise programme|Chest physio|Discharge planning"},
    "physio.mobility_plan": {"Current mobility": "c:Independent|With frame|With stick|Assistance of one|Assistance of two|Hoist", "Aids": "m:None|Frame|Stick|Crutches|Wheelchair",
                             "Exercises": "m:Bed exercises|Sit to stand|Walking practice|Stairs|Breathing exercises", "Precautions": "m:None|Hip precautions|Weight-bearing limit|Oxygen|Falls risk"},
    "occtherapy.adl_assessment": {"Washing and dressing": "c:Independent|Some help|Full help", "Toileting": "c:Independent|Some help|Full help",
                                  "Kitchen": "c:Independent|Some help|Not safe", "Home set-up": "m:Stairs|Bath only|Downstairs toilet|Lives alone|Carers",
                                  "Recommendations": "m:Equipment|Home visit|Package of care|Rehab|No needs"},
    "dietetics.nutrition_screen": {"Weight and change": "ns:kg:Now|3–6 months ago@weight", "Intake": "c:Normal|Reduced|Very poor|Nil by mouth", "Swallow": "c:Normal|Needs assessment|Modified diet",
                                   "Risk (as assessed)": "c:Low|Medium|High", "Plan": "m:Food chart|Weekly weight|Supplements|Dietitian review|Speech and language referral"},
    "dietetics.diet_plan": {"Diet type": "c:Normal|Diabetic|Renal|Low salt|High protein|High calorie", "Texture": "c:Normal|Soft|Minced and moist|Puree|Liquidised",
                            "Supplements": "m:None|Oral supplement drink|Protein powder|Snacks", "Monitoring": "m:Food chart|Weekly weight|Bloods"},
    "socialwork.assessment": {"Home situation": "c:Lives alone|With family|Care home|No fixed address", "Support network": "m:Family nearby|Friends|Community services|None",
                              "Finances": "c:No concerns|Needs help with bills|Needs help with hospital costs", "Concerns": "?m:Safeguarding|Carer stress|Housing|Substance use",
                              "Plan": "m:Financial aid application|Family meeting|Placement search|Community referral"},
    "billing.estimate": {"Room and bed days": "n:days:0-90", "Procedures and imaging": "r", "Medicines": "c:Standard|High-cost medicines", "Notes": "?t"},
    "records.release_log": {"Requester": "c:Patient|Insurer|Solicitor|Police|Other hospital", "Records asked for": "m:Discharge summary|Full notes|Imaging|Results",
                            "Consent seen": "yn", "Released on": "date@today"},
    "quality.incident_report": {"What happened": "c:Fall|Medicine error|Pressure injury|Patient identification|Equipment failure|Violence or aggression|Delay in care|Other",
                                "When and where": "t", "People involved (roles only)": "m:Nurse|Doctor|Patient|Visitor|Porter|Pharmacist",
                                "+Medicine involved": "t if What happened=Medicine error",
                                "Immediate action taken": "r:Patient assessed|Doctor informed|Area made safe|Family informed|Equipment taken out of use", "Harm": "c:No harm|Low harm|Moderate harm|Severe harm|Death",
                                "Suggested prevention": "?l"},
    "infection.hand_hygiene_audit": {"Ward": WARDS, "Moments observed": "n::1-200", "Compliance": "n:%:0-100", "Feedback given": "yn"},
    "cssd.cycle_record": {"Load number": "t", "Steriliser": "c:Autoclave 1|Autoclave 2|Low-temperature plasma", "Cycle": "c:134 °C porous load|121 °C|Low temperature",
                          "Indicator results": "x:Chemical indicator pass|Biological indicator pass|Bowie-Dick pass|Printout checked", "Released by": "t"},
    "housekeeping.terminal_clean": {"Room": "t", "Precautions": "c:Standard|Contact|Droplet|Airborne|C. difficile",
                                    "Steps done": "x:Curtains changed|Surfaces wiped|Mattress checked|Floor cleaned|Bathroom cleaned|Waste removed", "Products": "c:Detergent|Chlorine 1000 ppm|Sporicidal|Hydrogen peroxide vapour",
                                    "Signed off by": "t"},
    "biomed.work_order": {"Device and asset number": "t", "Fault": "c:Power|Alarm|Accuracy|Physical damage|Software|Battery",
                          "Action taken": "c:Repaired|Parts replaced|Sent to supplier|Condemned", "Parts": "?t", "Back in service": "yn", "+Expected back": "c:Today|This week|Waiting for parts|Not coming back if Back in service=No"},
    "nursing.staffing_note": {"Shift": "c:Morning|Afternoon|Night", "Staff on duty": "n:nurses:0-80", "Acuity": "c:Low|Moderate|High",
                              "Gaps": "n:posts:0-20", "Actions": "m:Agency nurse|Moved staff|Overtime|Escalated|None needed"},
    "ems.call_log": {"Caller": "c:Patient|Family|Bystander|Police|Clinic", "Location": "t", "Complaint": "c:Chest pain|Breathing problem|Collapse|Trauma|Stroke symptoms|Labour|Other",
                     "Unit sent": "t", "Times": "time@now"},
    "stores.purchase_request": {"Item": "t", "Quantity": "n::1-10000", "Reason": "c:Stock low|New service|Replacement|Urgent clinical need", "Budget code": "?t"},
}


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")[:40] or "field"


WHY_SUFFIX = "__why"
NOT_DONE_REASONS = ("Not applicable", "Not needed", "Deferred", "Patient declined", "Not available")


def _default(heading: str) -> str:
    """A sensible control when a heading has no spec of its own."""
    h = heading.lower()
    if h.endswith("?"):
        return "yn"
    if re.search(r"\btime\b|\btimes\b|\beta\b", h):
        return "time@now" if h in ("time", "times") else "t"
    if re.search(r"\bdate\b|\bdue\b|released on|next due", h):
        return "date"
    if "allerg" in h:
        return ALLERGY
    if "pain score" in h:
        return "s:0-10"
    if h in ("patient", "patient and bed"):
        return "t@patient"
    if h in ("ward", "wards", "location", "from", "to") or h.startswith("theatre"):
        return WARDS
    if h.startswith("shift") or h == "period":
        return "c:Morning|Afternoon|Night" if h.startswith("shift") else "c:This week|This month|This quarter"
    if re.search(r"urgency|priority", h):
        return "c:Routine|Urgent|Emergency"
    if re.search(r"\brisk\b|level|severity|discrepancy grade|harm", h) and "risks" not in h:
        return "c:Low|Moderate|High"
    if "consent" in h:
        return "c:Consent taken|Not yet|Lacks capacity, best interests"
    if re.search(r"weight", h) and "bearing" not in h:
        return "n:kg@weight"
    if re.search(r"^score$|compliance|\(%\)", h):
        return "n:%:0-100"
    if re.search(r"^vitals|observations$|^obs\b", h):
        return "v@vitals"
    if re.search(r"medicines|medicine list|charted|actions taken|to do|tasks|outstanding|jobs", h):
        return "r"
    if re.search(r"gaps|discrepanc|missing|failures|faults|concerns|problems|contradictions|duplicat|interactions|mismatch|errors|options|differential", h):
        return "l"
    if re.search(r"plan|actions|notes|steps|summary|history|findings|course|interventions|recommend|teaching|learning|evidence|instructions|timeline|what to|questions", h):
        return "l"
    return "t"


def parse(heading: str, spec: str) -> dict:
    heading = heading.lstrip("+").strip()
    when = None
    cond = re.search(r"\s+if\s+(.+?)\s*(!=|=)\s*(.+)$", spec)
    if cond:
        spec = spec[:cond.start()]
        when = {"field": _slug(cond.group(1)), "op": cond.group(2), "value": cond.group(3).strip()}
    optional = spec.startswith("?") or when is not None  # a follow-up is never a blocker
    spec = spec.lstrip("?")
    spec, _, prefill = spec.partition("@")
    kind, _, rest = spec.partition(":")
    f = {"name": _slug(heading), "label": heading, "required": not optional, "prefill": prefill or None,
         "options": [], "unit": None, "min": None, "max": None, "chips": [], "when": when, "other": False}
    if kind in ("c", "m", "x"):
        f["type"] = {"c": "choice", "m": "multi", "x": "checklist"}[kind]
        f["options"] = rest.split("|")
        f["other"] = kind in ("c", "m")
        if kind == "m" and f["options"][0].startswith(("None", "No ", "All ")):
            f["exclusive"] = f["options"][0]  # picking it clears the rest
    elif kind == "yn":
        f["type"] = "choice"
        f["options"] = rest.split("|") if rest else ["Yes", "No"]
    elif kind in ("n", "s"):
        f["type"] = "number" if kind == "n" else "scale"
        unit, _, rng = rest.partition(":") if kind == "n" else ("", "", rest)
        f["unit"] = unit or None
        if rng:
            lo, hi = rng.split("-")
            f["min"], f["max"] = float(lo), float(hi)
    elif kind == "ns":
        f["type"] = "numbers"
        unit, _, parts = rest.partition(":")
        f["unit"] = unit or None
        f["options"] = parts.split("|") if parts else ["Value"]
    elif kind == "v":
        f["type"] = "vitals"
    elif kind == "r":
        f["type"] = "rows"
        f["chips"] = rest.split("|") if rest else []
    elif kind in ("time", "date"):
        f["type"] = kind
    elif kind == "l":
        f["type"] = "long"
        f["chips"] = rest.split("|") if rest else []
    else:
        f["type"] = "text"
    if f["type"] in ("choice", "multi", "checklist") and len(f["options"]) <= 1:
        f["type"] = "text"
    if f["type"] in ("long", "rows"):  # narrative is welcome but never blocks saving: unanswered says "not documented"
        f["required"] = False
    return f


def _ordered(k: Kit, spec: dict[str, str]) -> list[tuple[str, str]]:
    """The document's headings in order, each followed by its `+` follow-up steps."""
    keys = list(spec)
    after: dict[str | None, list[str]] = {}
    last: str | None = None
    for key in keys:
        if key.startswith("+"):
            after.setdefault(last, []).append(key)
        else:
            last = key
    base = (list(spec) and [x for x in keys if not x.startswith("+")] or ["What is needed"]) if k.kind == "request" else list(k.headings)
    out: list[tuple[str, str]] = []
    for h in base:
        out.append((h, spec.get(h) or ("t" if k.kind == "request" else _default(h))))
        out += [(x, spec[x]) for x in after.get(h, [])]
    return out


def steps_for(k: Kit) -> list[dict]:
    """The form for one paperwork tool: its headings (or a request's fields), each with a fitting control."""
    out = [parse(h, s) for h, s in _ordered(k, SPECS.get(k.name, {}))]
    out.append({"name": "_notes", "label": "Anything else", "type": "long", "required": False, "options": [], "unit": None,
                "min": None, "max": None, "chips": [], "prefill": None, "when": None, "other": False})
    return out


def visible(f: dict, answers: dict) -> bool:
    """A follow-up shows only when the step it hangs on was answered the way it names."""
    w = f.get("when")
    if not w:
        return True
    v = answers.get(w["field"])
    if v in (None, "", []):
        return False
    hit = w["value"] in v if isinstance(v, list) else str(v) == w["value"]
    return hit if w["op"] == "=" else not hit


def _num(v) -> str:
    try:
        return f"{float(v):g}"
    except (TypeError, ValueError):
        return str(v).strip()


def _value(f: dict, v, why: dict | None = None) -> str:
    if v is None or v == "" or v == []:
        return ""
    if f["type"] == "checklist" and isinstance(v, list):
        why = why if isinstance(why, dict) else {}
        missing = [o for o in f["options"] if o not in v]
        done = "; ".join(v) if v else "none ticked"
        if not missing:
            return done + ". All done."
        return done + ". NOT DONE: " + "; ".join(f"{o} ({why[o]})" if why.get(o) else o for o in missing)
    if f["type"] == "multi" and isinstance(v, list):
        return "; ".join(str(x) for x in v)
    if f["type"] == "rows":
        rows = [str(x).strip() for x in (v if isinstance(v, list) else str(v).splitlines()) if str(x).strip()]
        return "\n".join(f"- {r}" for r in rows)
    if f["type"] == "numbers":
        vals = v if isinstance(v, list) else [v]
        unit = f" {f['unit']}" if f.get("unit") else ""
        parts = [f"{lab} {_num(x)}{unit}" for lab, x in zip(f["options"], vals, strict=False) if str(x).strip()]
        return "; ".join(parts)
    if f["type"] in ("number", "scale"):
        try:
            n = float(v)
        except (TypeError, ValueError):
            return str(v)
        s = f"{n:g}"
        if f["type"] == "scale" and f.get("max") is not None:
            s += f" out of {f['max']:g}"
        return f"{s} {f['unit']}".strip() if f.get("unit") else s
    return str(v).strip()


def compose(k: Kit, answers: dict) -> tuple[str, str]:
    """(document body, one-line summary) from the answers, word for word. Unanswered steps say 'not documented'."""
    lines, short = [], []
    for f in steps_for(k):
        if not visible(f, answers):
            continue
        val = _value(f, answers.get(f["name"]), answers.get(f["name"] + WHY_SUFFIX))
        if f["name"] == "_notes":
            if val:
                lines.append(f"OTHER NOTES:\n{val}")
            continue
        if f["required"] and not val and f["type"] == "checklist":
            val = "none ticked"
        lines.append(f"{f['label'].upper()}:\n{val or 'not documented'}")
        if val and len(short) < 3:
            one = val.replace("\n- ", "; ").lstrip("- ")
            short.append(one if len(one) < 50 else one[:47] + "…")
    return "\n\n".join(lines), " · ".join(short)


def missing(k: Kit, answers: dict) -> list[str]:
    return [f["label"] for f in steps_for(k)
            if f["required"] and f["type"] != "checklist" and visible(f, answers) and not _value(f, answers.get(f["name"]))]


def check() -> None:
    """Every spec must name a real tool and real headings, so a typo can't silently drop a step."""
    for name, spec in SPECS.items():
        k = KIT_BY_NAME.get(name)
        if k is None:
            raise ValueError(f"forms: no tool {name}")
        if k.kind != "request":
            extra = {h for h in spec if not h.startswith("+")} - set(k.headings)
            if extra:
                raise ValueError(f"forms: {name} has no heading {sorted(extra)}")
        steps = steps_for(k)
        names = [f["name"] for f in steps]
        for i, f in enumerate(steps):
            w = f.get("when")
            if w and w["field"] not in names[:i]:
                raise ValueError(f"forms: {name} step {f['label']!r} follows {w['field']!r}, which isn't an earlier step")
            if w:
                parent = steps[names.index(w["field"])]
                if parent["options"] and w["value"] not in parent["options"]:
                    raise ValueError(f"forms: {name} step {f['label']!r} waits for {w['value']!r}, not an option of {parent['label']!r}")
