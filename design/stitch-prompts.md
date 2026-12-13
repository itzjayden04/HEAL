# HEAL: Google Stitch prompts for every screen

How to use this in Stitch:
1. Choose **Web** (desktop, 1440px wide).
2. Paste **Prompt 0 (design system and shell)** first and generate. This sets the look for everything.
3. Then paste each screen prompt below **one at a time**, in the same project, so Stitch keeps the same style. Start each one with "Using the same HEAL design system and app shell, ..." (already included).
4. Export as **HTML + Tailwind** and drop the files in the repo under `/design/stitch/` (or send them to Neoh / KOW) so we can port them into the Next.js components.

All names, MRNs and medical data in the designs must be fictional.

> These prompts made the first Stitch exports (day 2). The app has moved on since: the coordinator is now **Chat** (with the Olive mascot), the task board is the **Task List** (a focus-style to-do list, not a kanban), and two-column screens use golden-ratio splits. The README describes the app as it is now.

---

## Prompt 0: Design system and app shell (paste first)

```
Design a desktop web app called HEAL: a role-based, multi-agent hospital operating layer. Staff log in, pick their role, and see only the tools and AI agents for that role. AI agents do paperwork automatically, but anything clinical (doses, imaging, surgery) is only a SUGGESTION that a human must approve.

Visual style: calm, clinical, trustworthy, modern. Think Linear meets a modern EHR. White surfaces on a very light slate background (#F8FAFC), slate-900 text, slate-200 borders, rounded-lg cards, very subtle shadows, generous but dense spacing. Font: Inter. Icons: Lucide-style line icons.

Colours with fixed meanings (use them consistently on every screen):
- Primary teal #0F766E (buttons, active nav, links)
- Amber #D97706 = "AI suggestion, needs human approval" (T2)
- Blue #2563EB = "AI did this automatically, logged" (T1)
- Slate grey = read-only / informational (T0)
- Red #DC2626 = critical alerts only (triage level 1, allergy clash, abnormal result)
- Green #16A34A = available / done / approved
Triage pills: 1 red, 2 orange, 3 yellow, 4 green, 5 blue.

Autonomy tier badges (small pill, used everywhere an agent or tool appears):
T0 "Read" (slate), T1 "Auto" (blue), T2 "Needs approval" (amber), T3 "Human only" (dark slate with lock icon).

App shell used by every screen:
- Top bar (64px): HEAL wordmark with a small heart-pulse logo; global search "Search patients, MRN, beds..."; a ROLE SWITCHER dropdown showing the current role with a coloured chip (Reception, ED Nurse, ED Physician, Radiologist, Pharmacist, Ward Nurse, Lab Tech, Bed Manager, Discharge Coordinator, Admin); an "Approvals" bell with an amber count badge; a notifications icon; user avatar with name and shift time.
- Left sidebar (240px, collapsible): navigation items that change by role, then a section "Your agents" listing the AI agents active for this role, each row with agent name, a status dot (idle grey, working pulsing teal, waiting amber), and a tier badge.
- Main content area with a page title, breadcrumb, and page actions at top right.
- Right drawer (380px, collapsible, open by default): "Chat", the AI coordinator. Shows messages between the user and Chat, cross-department updates ("Radiology: CT head for Aiman R. done"), and suggested next actions as small cards with buttons.

AI suggestion card component (reused on many screens): amber left border, header "Suggested by <Agent name>" with T2 badge, the proposed action in bold, a "How this was calculated" collapsible section showing the deterministic rule used, a short AI-written rationale in grey italic, and three buttons: Approve (teal), Edit (outline), Reject (ghost red). After approval it turns green with "Approved by Dr. X at 14:02".

Generate the shell with an empty main area showing a welcome card for the current role.
```

---

## Shared screens (every role can reach these)

### 1. Login and role selection
```
Using the same HEAL design system, design the login screen: centred card on a soft teal-to-slate gradient background, HEAL logo, staff ID and password fields, "Sign in" button, and a small "Demo mode: all data is synthetic" notice. After sign-in, a second step shows a grid of role cards (Reception, ED Nurse, ED Physician, Radiologist, Pharmacist, Ward Nurse, Lab Tech, Bed Manager, Discharge Coordinator, Admin), each with an icon, department name, and a one-line description of what that role sees. One card is selected with a teal ring and a "Continue" button.
```

### 2. Approvals queue
```
Using the same HEAL design system and app shell, design the Approvals screen. Tabs at top: Pending (amber count), Approved, Rejected, All. Filters: department, agent, patient, urgency. A list of AI suggestion cards, each showing: patient name, MRN and bed; what is proposed (e.g. "Ceftriaxone 2 g IV every 24 h"); the agent that suggested it; time waiting; the rule used ("Fixed dose 2 g, eGFR 72, no renal adjustment, no penicillin allergy"); the AI rationale; and Approve / Edit / Reject. Selecting a card opens a detail panel on the right with the full calculation, patient allergies and weight, and a required "Reason" text box for rejections. Show a bulk "Approve selected" action disabled with a tooltip "Clinical approvals must be reviewed one at a time".
```

### 3. Patient chart and timeline
```
Using the same HEAL design system and app shell, design the Patient screen. Header band: patient name, age, sex, MRN, weight, eGFR, allergy chips in red ("Penicillin", "NSAIDs"), current location and bed, encounter status pill, attending clinician. Below, tabs: Timeline, Vitals, Orders, Medications, Imaging, Labs, Notes, Documents. The Timeline tab shows a vertical timeline across departments (Arrived at reception, Triage level 2, Seen by ED physician, CT ordered, Ceftriaxone approved, Admitted to Ward 3B, Discharge started), each event with time, department colour dot, actor (human or agent name), and tier badge. Pending AI suggestions for this patient are pinned at the top as amber cards. A small vitals sparkline card sits on the right.
```

### 4. Task List
```
Using the same HEAL design system and app shell, design the Task List: a kanban board with columns Blocked, To do, In progress, Done. Each task card shows title, patient, department colour tag, assigned role or agent, due time, and tier badge. Blocked cards show a "Waiting on" line listing the tasks they depend on with links ("Waiting on: CT report, Pharmacy verification"). A toggle switches to a list view. A side panel shows a small dependency graph for the selected task (boxes and arrows from prerequisite tasks to this one).
```

### 5. Chat console (full page)
```
Using the same HEAL design system and app shell, design the Chat screen, the AI coordinator that orchestrates work between departments. Left: a "Patient journeys in flight" list, each with patient, current step and a progress bar. Centre: a flow diagram for the selected patient showing departments as nodes (Reception, ED, Radiology, Pharmacy, Ward, Discharge) with arrows, each node coloured by status (done green, in progress teal, waiting amber, not started grey). Right: the Chat conversation and an event feed of hand-offs ("ED Physician Agent asked Radiology Agent for CT head", "Bed Manager Agent reserved Ward 3B Bed 12"). A top banner reads "Chat coordinates and drafts. Clinical decisions always need a human."
```

### 6. Bed board
```
Using the same HEAL design system and app shell, design the hospital Bed Board. Top summary strip with counts: Free, Occupied, Cleaning, Blocked, and Expected discharges today. Filters by ward and bed type (general, isolation, ICU, resus). Main area: beds grouped by ward (ED Resus, ED Cubicles, Ward 3A, Ward 3B, ICU), each bed a tile coloured by status, showing bed label, patient initials, length of stay, and small icons for isolation or fall risk. Hovering a tile shows a popover with patient summary and "Assign / Move / Mark clean" actions. A side panel lists "Patients waiting for a bed" with triage level and wait time, and an AI suggestion card "Suggested: assign Aiman R. to Ward 3B Bed 12".
```

### 7. Audit log
```
Using the same HEAL design system and app shell, design the Audit Log: a dense, filterable table with columns Time, Actor (avatar for humans, robot icon for agents), Actor type, Role, Action, Patient, Entity, Tier badge, and Details. Filters: date range, actor type (Human / Agent / System), tier, department, patient. Clicking a row expands a JSON-style details panel showing before and after values. An "Export CSV" button at top right and a notice "Every agent action is logged and cannot be edited".
```

### 8. Notifications and alerts
```
Using the same HEAL design system and app shell, design a notifications dropdown panel and a full Notifications page. Group by Today and Earlier. Types: critical alert (red, e.g. "Allergy clash blocked: Amoxicillin for patient with penicillin allergy"), approval needed (amber), task done (green), agent update (blue). Each item has an icon, short text, patient link, time, and "Mark as read".
```

---

## Role screens

### 9. Reception: front desk
```
Using the same HEAL design system and app shell with role set to Reception, design the Reception dashboard. Left: a "Register patient" form (full name, IC/passport number, date of birth, sex, phone, address, emergency contact, chief complaint, arrival mode) with an "Existing patient found" match suggestion at the top. Right: "Today's arrivals" table (time, name, MRN, complaint, status: Registered / Waiting triage / In ED) and a small bed availability summary. A blue T1 card shows "Registration Agent drafted the patient record from the referral letter. Review and save." Sidebar nav: Front desk, Arrivals, Appointments, Bed board, Task List.
```

### 10. ED Nurse: triage
```
Using the same HEAL design system and app shell with role set to ED Nurse, design the Triage screen. Left: waiting queue with time since arrival, sorted by wait time, with red flags for long waits. Centre: triage form for the selected patient: vitals inputs (HR, BP, RR, SpO2, temperature, pain score, GCS), chief complaint, quick symptom checkboxes, weight. Right: an amber AI suggestion card "Suggested triage level 2 (Emergent): SpO2 91%, HR 118" with the scoring rule shown and Accept / Change buttons; below it, a blue T1 card "Triage note drafted" with the generated note text. Sidebar nav: Triage queue, ED board, Vitals, Bed board, Task List.
```

### 11. ED Nurse / ED Physician: ED board
```
Using the same HEAL design system and app shell, design the ED Board: a large tracking table of all current ED patients with columns Bed, Patient, Age/Sex, Triage pill, Complaint, Time in ED (turns amber after 2h, red after 4h), Nurse, Doctor, Pending (icons for labs, imaging, meds, approvals), and Disposition (Admit / Discharge / Undecided). Summary chips at top: patients in ED, waiting to be seen, boarding (admitted but no bed), average wait. Row click opens the patient chart.
```

### 12. ED Physician: workspace
```
Using the same HEAL design system and app shell with role set to ED Physician, design the ED Physician workspace. Left: "My patients" list with triage pills and pending-item icons. Centre: the selected patient with a summary card (vitals, allergies, weight, eGFR, history), a notes editor with an AI-drafted HPI and assessment marked "Draft by ED Scribe Agent (T1)", and an Orders panel to order labs, imaging, and medications. When the doctor picks a medication, show an amber suggestion card with the dose computed from the formulary: drug, dose, route, frequency, "Weight 70 kg x 15 mg/kg = 1050 mg, capped at max 1000 mg", renal check, allergy check, and the AI rationale. Right: "Approvals waiting for you" list. Disposition buttons at bottom: Admit, Discharge, Refer.
```

### 13. Radiologist: worklist
```
Using the same HEAL design system and app shell with role set to Radiologist, design the Radiology worklist. A table of imaging studies with columns Priority (STAT red, Urgent amber, Routine grey), Patient, Study (e.g. CT Head non-contrast), Clinical question, Ordered by, Ordered at, Status (Ordered, Scheduled, Acquired, Reported). Filters by modality (X-ray, CT, MRI, US). An AI suggestion card at the top: "Protocol suggestion: CT Head non-contrast. Reason: head injury, on anticoagulants" with Approve / Change.
```

### 14. Radiologist: report editor
```
Using the same HEAL design system and app shell with role set to Radiologist, design the Report screen. Left: a placeholder image viewer panel (dark background with a grey scan silhouette, toolbar for zoom, window, measure) labelled "Image viewer placeholder". Right: a structured report editor with sections Technique, Findings, Impression, a "Draft by Radiology Agent (T2), not signed" amber banner, the drafted text, a "Critical finding" toggle that notifies the ordering doctor, and buttons Sign report (teal) and Discard draft.
```

### 15. Pharmacist: verification queue
```
Using the same HEAL design system and app shell with role set to Pharmacist, design the Medication Verification screen. Left: a queue of medication orders waiting for verification with patient, drug, dose, ordered by, and flags (allergy, renal, interaction, high-alert drug). Centre: the selected order with a calculation breakdown table (rule, patient value, result): weight-based dose, max single dose cap, eGFR and renal factor, final rounded dose. A red banner appears if there is an allergy clash. An amber AI rationale card explains the dose in plain language. Buttons: Verify, Modify, Reject with reason. Right: patient's current medication list and an interaction checker.
```

### 16. Pharmacist: formulary
```
Using the same HEAL design system and app shell with role set to Pharmacist, design the Formulary screen: a searchable table of about 30 drugs with columns Drug, Class, Route, Frequency, Dose rule (e.g. "15 mg/kg" or "Fixed 1 g"), Max single dose, Max daily dose, Renal adjustment ("eGFR < 30: 50%"), and Allergy group. Clicking a drug opens a side panel with the full rule and a dose calculator (enter weight and eGFR, see the result and the step-by-step working).
```

### 17. Ward Nurse: ward overview
```
Using the same HEAL design system and app shell with role set to Ward Nurse, design the Ward screen for Ward 3B. Top: the ward's beds as tiles (same style as the bed board). Below: a "Due now" list of medication rounds and observations with tick boxes, and a "Handover" card with an AI-drafted SBAR handover note per patient marked T1 Draft with "Review and save". Alerts for overdue observations in amber. Sidebar nav: My ward, Med rounds, Observations, Handover, Discharges, Task List. Also design a tablet-width (1024px) version of this screen.
```

### 18. Ward Nurse / Discharge Coordinator: discharge workflow
```
Using the same HEAL design system and app shell, design the Discharge screen for one patient. A horizontal stepper: Medically fit, Medications reconciled, Discharge summary, Follow-up booked, Transport arranged, Bed released. Each step shows who or which agent owns it, status, and a tier badge. Below: the AI-drafted discharge summary (T1 draft) in an editable document view, a "Take-home medications" table where each item needs pharmacist approval (amber), a follow-up appointment card, and a final "Complete discharge" button that stays disabled until all steps are done, with a tooltip listing what is still missing.
```

### 19. Lab Tech: lab worklist (MVP stub department)
```
Using the same HEAL design system and app shell with role set to Lab Tech, design a simple Lab worklist: table of lab orders (patient, test such as FBC, U&E, CRP, troponin, priority, ordered at, status: Ordered, Collected, Processing, Resulted) and a result entry panel with reference ranges, where abnormal values turn red and a "Notify doctor" toggle. Add a small grey banner "Lab is an MVP department: configured from its manifest".
```

### 20. Bed Manager: capacity
```
Using the same HEAL design system and app shell with role set to Bed Manager, design the Capacity screen: KPI cards (occupancy %, ED boarders, expected discharges, beds in cleaning), a bar chart of occupancy by ward, a list of patients waiting for beds ranked by priority, and amber AI suggestions for bed assignments with Approve / Reject.
```

### 21. Admin: agents, tools and role manifests
```
Using the same HEAL design system and app shell with role set to Admin, design the Configuration screen with three tabs. "Agents": a table of AI agents (name, department, description, max tier badge, tools count, enabled toggle). "Tools": a table of tools (name, department, tier badge, approver role). "Role manifests": a list of roles on the left and, on the right, a read-only preview of the selected role's manifest showing nav items, visible panels, allowed tools and agents as chips, and a JSON view toggle. Include a lock icon note: "T2 tools can only create approval requests. They can never change clinical records."
```

### 22. Other departments placeholder
```
Using the same HEAL design system and app shell, design a generic "Department coming soon" page used by MVP stub departments (Surgery, ICU, Billing, Physiotherapy, Dietetics). It shows the department icon and name, a short description, the agents and tools defined in its manifest as chips with tier badges, and a grey "Configured, not yet active in this demo" state.
```

---

## States to generate (optional, ask Stitch for each after the main screens)

```
For the Approvals screen and the ED Board, also generate: an empty state (friendly illustration, "Nothing waiting for you"), a loading skeleton state, and an error state ("Can't reach HEAL server. Retrying...").
```

```
Generate a dark mode version of the ED Physician workspace using the same colour meanings (teal, amber, blue, red, green) adjusted for dark backgrounds.
```
