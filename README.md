# HEAL

## Test logins

Open **https://heal.up.railway.app**, pick a role, then enter its username and password. There is one account for each of the 41 roles. The Administrator can open every other role's workspace. All patients are fictional; please don't enter real patient details.

| Role | Username | Password | Role | Username | Password |
|------|----------|----------|------|----------|----------|
| Administrator | `admin` | `admin` | Pathologist | `pathologist` | `pathologist` |
| ED Physician | `ed_physician` | `ed_physician` | Blood Bank Scientist | `blood_bank` | `blood_bank` |
| Physician (Medicine) | `physician` | `physician` | Pharmacist | `pharmacist` | `pharmacist` |
| Surgeon | `surgeon` | `surgeon` | Physiotherapist | `physiotherapist` | `physiotherapist` |
| Orthopaedic Surgeon | `orthopaedic` | `orthopaedic` | Occupational Therapist | `occupational_therapist` | `occupational_therapist` |
| Obstetrician | `obstetrician` | `obstetrician` | Dietitian | `dietitian` | `dietitian` |
| Paediatrician | `paediatrician` | `paediatrician` | Medical Social Worker | `social_worker` | `social_worker` |
| Intensivist | `intensivist` | `intensivist` | Reception | `reception` | `reception` |
| Anaesthetist | `anaesthetist` | `anaesthetist` | Bed Manager | `bed_manager` | `bed_manager` |
| Psychiatrist | `psychiatrist` | `psychiatrist` | Medical Records and Coding | `records_coder` | `records_coder` |
| Clinic Doctor (Outpatients) | `clinic_doctor` | `clinic_doctor` | Billing Officer | `billing` | `billing` |
| ED Nurse | `ed_nurse` | `ed_nurse` | Porter | `porter` | `porter` |
| Ward Nurse | `ward_nurse` | `ward_nurse` | Housekeeping | `housekeeping` | `housekeeping` |
| ICU Nurse | `icu_nurse` | `icu_nurse` | Sterile Services (CSSD) | `cssd` | `cssd` |
| Midwife | `midwife` | `midwife` | Infection Control Nurse | `infection_control` | `infection_control` |
| Theatre Nurse | `ot_nurse` | `ot_nurse` | Biomedical Engineer | `biomedical` | `biomedical` |
| Dialysis Nurse | `dialysis_nurse` | `dialysis_nurse` | Quality and Patient Safety | `quality` | `quality` |
| Nurse Manager | `nurse_manager` | `nurse_manager` | Ambulance Dispatcher | `ems_dispatcher` | `ems_dispatcher` |
| Radiologist | `radiologist` | `radiologist` | Stores and Supplies | `stores` | `stores` |
| Radiographer | `radiographer` | `radiographer` | Food Services | `food_services` | `food_services` |
| Lab Scientist | `lab_tech` | `lab_tech` |  | |  |

## About HEAL

A unified, role-based, multi-agent hospital operating layer. Built for the Slay Hack hackathon.

One shared shell for the whole hospital: **41 work types** across doctors, nursing, diagnostics, pharmacy and allied health, and operations, each with **its own agent** holding the tools that job uses every day (123 tools in all). Staff sign in with a username and password, then pick a work type; a person can hold several (for example Physician and Clinic Doctor). The work type decides the workspace, the agent and what the person can sign.

Every department, work type, agent and tool is defined in one file, `api/app/hospital.py`, and synced into the database on every start, so a deploy brings new ones without reseeding. Most tools are one line there, built from four kinds in `api/app/kit.py`: **note** (drafts a patient document a human signs), **doc** (team paperwork such as an incident report), **request** (a job sent to another team's Task list) and **suggest** (a clinical suggestion a named human must approve). **Chat** coordinates hand-offs between departments. Every agent goes by one name, **Olive** (the green Sprout mascot), shown with its role: "Olive · Pharmacist", "Olive · Ward Nurse". Nobody renames an agent or changes its face. Every agent tool has an **autonomy tier**:

| Tier | Meaning | Enforced how |
|------|---------|--------------|
| T0 | Read only | Tool gets a read-only context; may only write `audit_log` |
| T1 | Draft or execute paperwork, logged | Tool gets a session; every call is audited |
| T2 | Suggest only, a human must confirm | Tool gets **no session**, only `propose()`, which inserts into `approvals`. A `before_flush` guard rolls back any write to another table |
| T3 | Out of scope | Cannot be registered as a tool |

Dosing is **deterministic** from the formulary (`api/app/dosing.py`). The LLM only writes the plain-language rationale. HEAL never controls machines. The seeded patients and formulary are sample records until your own data is loaded.

## Layout

```
api/     FastAPI backend (Python 3.12)
  app/models.py      Postgres schema
  app/autonomy.py    Tier enforcement and tool runner
  app/tools.py       Agent tools (T0/T1/T2)
  app/dosing.py      Deterministic dose calculation
  app/llm.py         DeepSeek client, with an offline stub when no key is set
  app/auth.py        Staff sign-in: PBKDF2 passwords, session tokens, identity from the session
  app/liaison/       Chat: intent catalogue, classifier (keywords + DeepSeek JSON), router ("liaison" in code, routes and tables)
  app/forms.py       Step-by-step form language for every paperwork and request tool (My agent, Chat frames)
  app/stay.py        A patient's stay and services (bed, room class, diet, care, extras) and the linked updates
  app/doctor.py      Diagnosis compare and prescription check for every doctor role
  app/knowledge.py   Shared knowledge base search (BM25), used before every AI call
  app/messages.py    Staff messages: Notifications inbox, channels and groups
  app/seed.py        Sample records (patients, beds, formulary, agents, role manifests)
  tests/             pytest
web/     Next.js 15 + Tailwind 4 frontend
  app/globals.css         Design tokens: colours, type scale, tier and triage colours (restyle here)
  app/login/              Sign-in (username and password)
  components/ui.tsx       Design system: buttons, cards, tier badges, triage pills, tabs, empty states
  components/clinical.tsx Patient line, vitals grid, agent suggestion card
  components/overlay.tsx  Menus and sheets (iOS-style popovers and side or bottom sheets)
  components/buddy.tsx    Olive, the Sprout mascot (inline SVG, blinks, respects reduced motion)
  components/glossary.ts  Plain-words meanings behind every (i) button
  components/shell/       Header with the status island, sidebar, Chat panel (LiaisonDrawer.tsx), help sheet
  components/views/       One file per area (ed, ward, pharmacy, radiology, reception, admin, tasks, profile,
                          requests = Activity, activity = Log, steps = My agent forms, common)
  lib/layout.ts           Panels, docking and their golden-ratio default sizes
  lib/store.tsx           One shared, auto-refreshing snapshot of the hospital for every screen
design/  Google Stitch prompts, and the Stitch exports the UI was built from (design/stitch/)
```

### UI notes for tweaking

- Every colour, font size and shadow is a token in `web/app/globals.css`. Change it there, not in screens.
- Icons are [Material Symbols](https://fonts.google.com/icons) (self-hosted from npm). Use `<Icon name="..." />`.
- Screens live behind the URL hash, so you can link straight to one: `/#ed-board`, `/#patient/3`, `/#approvals/2`, `/#tasks`, `/#patients` (Patient profile), `/#requests` (Activity), `/#activity` (Log).
- Amber always means "a human must approve", blue means "an agent did this on its own". Keep it that way.
- Light and dark mode: colours are `--c-*` variables on `:root` and `:root[data-theme="dark"]`. Use the `dark:` variant for one-off tweaks.
- **Page colours**: each page has a hue (`viewHue` in `lib/roles.ts`) for its menu icon and header tile. Red, amber and green stay reserved for safety and status, so never use them as decoration or as an accent.
- **Loading**: use the shapes in `components/skeleton.tsx` (`SkeletonRows`, `SkeletonForm`, `SkeletonChat`, `PageSkeleton`), never the word "Loading".
- The **status island** in the header shows the most urgent thing (safety block, sign-offs, tasks) and opens into rings plus everything that needs you. Add new alerts in `components/shell/notifications.ts`.
- `Stat` takes `ring={0..1}` for a progress ring; `IconTile` gives the coloured iOS-style symbol tiles. On a wide page the hero stat takes 2 of 5 tracks; on a mid-width page it gets its own row over three equal cards.
- **Glass**: floating things (menus, search results, the open island, help, pickers) use iOS-style frosted glass from Tailwind `@utility` classes in `globals.css`: `glass` for panels, `glass-pill` for the island, `glass-bar` for the header and phone tab bar (blur on `::before`, so popovers inside can still blur the page), `glass-dark` for toasts and tooltips. Cards, sheets and forms stay solid. Reduced-transparency settings get near-solid surfaces. Keep glass as `@utility`: plain CSS outside Tailwind's layers beats utilities and breaks positioning.
- **Golden ratio**: two-column screens use `grid-golden` (work area | context rail) or `grid-golden-list` (list | detail), split 61.8 : 38.2. The page body is a container (`@container/page`), so splits open with container queries such as `@4xl/page:grid-golden` and stack when Chat or another panel leaves the page too narrow.
- **Olive** is the only agent face: use `<Mascot />` from `components/buddy.tsx`.

## Run locally

You need Docker, Python 3.12+ and Node 20+.

```bash
# 1. Database
docker compose up -d

# 2. API (http://localhost:8000, docs at /docs)
cd api
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
cp .env.example .env               # leave DEEPSEEK_API_KEY empty to use the stub
python -m app.seed --reset
uvicorn app.main:app --reload

# 3. Web (http://localhost:3000), in a second terminal
cd web
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000, **pick a role, then sign in**. Every start makes sure there is one account per role, with the role's key as both username and password (`admin`/`admin`, `midwife`/`midwife`, `icu_nurse`/`icu_nurse`, and so on for all 41 roles). Existing accounts are never overwritten.

- **Staff** reach only their own role's page. The server refuses another role's workspace, admin endpoints and front-desk registration.
- **Administrator** signs in only as Administrator and gets **Staff** (accounts, activity statistics, who is signed in), the **Front desk**, agent governance and the audit log. To see another role's workspace, use *Open a role's workspace* on the admin home: every entry is audited, and a *Back to admin* bar stays on screen until you return.
- **Passwords** are set only by the administrator; staff cannot change their own. The administrator can read a staff member's current password on the Staff page (hidden until asked, and every look is written to the audit log). That copy is encrypted with `SECRET_KEY`; set it on Railway (any long random string).

Around the app: the **dynamic island** at the top tracks live progress for your role (the job you started, rings for your shift, what needs you), **/** opens help and quick jump, **(i)** buttons explain jargon, and a toast confirms each action.

### Navigation

Every role gets the same order: **Overview**, **Notifications**, then the role's own screens, then **Approvals**, **Task list**, **Bed board**, **Patient profile**, **My agent**, **Activity**, **Knowledge** and **Log**. Housekeeping, CSSD, biomedical, stores and quality have no Patient profile. The administrator's order is Overview, Notifications, Front desk, Approvals, Task list, Bed board, Patient profile, Staff, My agent, Activity, Knowledge, Agent governance, Log and Audit log. The order lives in `role_nav()` in `api/app/hospital.py` and syncs on every API start.

- **Task list** (`/#tasks`) is a focus-style to-do list. Smart lists on the left (My Day, Important, Planned, Planner, Calendar, My team, Urgent, Waiting, All tasks, then one per team; a chip row on phones), an *Add a task* bar with priority, due time, team and patient, compact rows with a round tick and a star, completed tasks folded away, and a detail pane with steps, due time, priority, note, patient and who asked. Requests from other teams land here. **Planner** shows one day by the hour and **Calendar** the month: drag a task to set or change its due time, with overdue and untimed tasks listed beside the day.
- **Patient profile** (`/#patients`) is the hub for one patient. Its tabs depend on the role: Summary, Clinical, Room and services, Tasks, Documents, Timeline and Front-desk details.
- **Activity** (`/#requests`) lists everything you asked Chat to do, live: count cards (Needs you, On the way, Done, Stopped) that filter the list, search, sort by day, patient or kind, and a progress stepper on each request (Asked, Routed, Waiting for sign-off, Signed...). From a row you can open the record or patient, follow up in Chat (it fills the box but never sends), ask again or copy the reference.
- **Log** (`/#activity`) is the plain-words record of what you, your agent and your team did. The administrator also has the full **Audit log**.

### You choose, HEAL fills in

HEAL never picks for staff where the choice is part of the job. It starts each form with what it already knows (the asker's own answers, the charted vitals, the record), and everything stays editable:

- **Requests in the Task list** (theatre booking, admission, transfer, porter, housekeeping, diet, instruments, dialysis, follow-up): the receiving team presses *Arrange it* to choose theatre, date, time, list position, after-surgery plan, equipment and porter, or **any bed on the board** (filter by ward and bed type), with room class up to a VIP suite, diet and meals, special care and extras for the family.
- **Bed board**: put a patient in a bed, hold, release or move it, mark it clean, send it for cleaning, take it out of service.
- **Triage**: set the level by hand, or change the suggested level when approving. **Bed suggestions** have a bed picker on the approval card.
- **Front desk**: visit type (Emergency, Clinic, Admission, Day case, Maternity), department, allergies, payer, next of kin and language.
- **Discharge**: destination, date and time, transport, follow-up, equipment and teaching.
- **Radiology report**: template by study, comparison, contrast and result urgency. A critical result must say who was told.
- **Pharmacy verify**: supply source, days and any intervention, or **query** the order back to the prescriber with reasons. **Dose record (eMAR)**: given, given late or not given, with time, site and reason.
- **Shift handover**: editable SBAR, a checklist (resus status, mobility, lines, watch for, escalate if, waiting on) and who takes over. Signing files it in the case folder.

### Linked updates

One change sets off what follows it (`api/app/stay.py`), and each step shows on the patient timeline. A bed move books the clean of the old bed, and a still-dirty new bed gets an urgent clean. Marking a bed clean closes its cleaning job. A diet change goes to the kitchen, isolation alerts infection control, and a Private or VIP room tells billing. Whoever asked for a task is told when it starts, finishes or is booked. Blocked tasks unlock when the task they wait on is done. Urgent and critical imaging results reach the ordering doctor's team as a task. A pharmacy query holds the give task until the order is verified, and a missed dose goes back to the prescriber.

### My agent

Each role's **My agent** page holds its tools as step-by-step forms (`api/app/forms.py`, drawn by `web/components/views/steps.tsx`), with a control that fits each step: a vitals panel that turns amber outside the usual adult range, side-by-side numbers (Apgar 1/5/10 min, wound L×W×D, ventilator settings), build-a-list rows (medicine lists with formulary suggestions, operation steps), follow-up questions that appear only for the answer they depend on, checklists that ask a reason for each unticked item, and an *Other* answer on every pick list. Keys 1 to 9 pick, Enter moves on. `forms.check()` validates every follow-up at start.

- **Diagnosis compare** takes several presentations at once (for example chest pain with shortness of breath), merges their tables and ranks every diagnosis once on all the evidence. It asks when it started, groups findings under each presentation and shows which came from charted vitals, which you can untick.
- **Calculators** fill weight, age and sex from the record when you pick the patient, and show the charted vitals used for any box left blank.

### Chat

Press **Open Chat** in the header (or Ctrl/Cmd+Alt+B) and type what you need, several things at once if you like:

> New patient Ali Hassan, 54M, chest pain. Suggest triage and get a CT head

Chat (ideas from MyTadbir's intent router; `app/liaison/` in the code):
1. **Classifies** each part to an intent and department (keyword lexicon first; DeepSeek JSON when a key is set and the keywords aren't sure). Model output is checked against the catalogue and the formulary.
2. **Splits** bundles into separate requests (`LX-YY-000001`), and **orders** them: open the case folder first, triage before orders. A part that asks for something no intent covers (a referral, an admission) becomes a task for the right team instead of being folded into the request before it.
3. **Scores confidence**: below 50% it asks one question; 50 to 75% it routes but flags it, and confirms before any write.
4. **Asks instead of guessing**: missing name, age, drug or study, or an ambiguous patient, and resumes when you answer. The other requests in the message still run; one that depends on the answer waits and then runs by itself.
5. **Keeps context**: "paracetamol for him" means the patient you were just talking about.
6. Runs every request through the same tier guard as everything else. Anything that acts on a patient or a machine is refused.

**Files and voice.** The paperclip (or drag and drop, or paste) attaches up to 3 PDFs, images or text files, 10 MB each. The API reads them to text only, nothing looks at the picture itself: `pypdf` for a PDF's text layer, Tesseract OCR (English and Malay) for images and for scanned PDF pages (rendered with `pypdfium2`). DeepSeek then answers from that text, and if you asked for something HEAL can do ("open a case for this patient"), Chat routes it like a typed message, through the same tiers. Follow-up questions use the last file sent. The mic button uses the browser's own speech-to-text (Chrome, Edge, Safari) and puts the words in the message box to check before sending. On Railway, `api/railpack.json` installs Tesseract; locally run `apt install tesseract-ocr tesseract-ocr-msa` or `brew install tesseract tesseract-lang`. Without it, PDFs with text still work and images say OCR isn't installed.

### Shared knowledge base (RAG)

Every agent reads the same reference library before it answers or drafts: `api/knowledge/` holds 49 written guides (emergency care, wards, ICU, maternity, children, pharmacy, diagnostics, infection control, operations, records and HEAL's own rules), each split into sections and naming its sources, and `api/app/knowledge.py` adds sections built from code at start (who does what from `hospital.py`, every calculator's published basis from `calc.py`, the CPIC gene rules from `pgx.py`). Search is BM25 in process, with abbreviations and British/American spellings folded (PPH, post-partum hemorrhage), so it needs no extra service. The best sections go into every AI call (drafts, dose and triage rationales, the doctor's second opinion, Chat answers and plans) as reference, never as patient facts, and Chat lists the sections it used under each answer. Without a DeepSeek key, Chat answers general questions by quoting the best section. Staff browse and search the same library on the **Knowledge** page. To add or correct guidance, edit a Markdown file and restart: nothing is retrained.

Each request is filed into the patient's **case folder** (the visit is the folder, document types are branches, items are leaves), shown on the patient page.

### Walkthrough (about 3 minutes, as admin using *Open a role's workspace*, or sign in as each role)

1. **Reception**: register a walk-in at the Front desk, picking the visit type and department. They join the triage queue.
2. **ED Nurse**: open them in Triage, record vitals, press *Suggest triage level*, keep or change the level and approve.
3. **ED Physician**: approve the CT head and the paracetamol dose. The amoxicillin suggestion is blocked by the penicillin allergy and cannot be approved. Then send *Request admission* from My agent.
4. **Pharmacist**: verify the paracetamol order (pick the supply source and days). **Radiologist**: open the CT, pick a template, sign the report (human only).
5. **Bed Manager**: open the admission in the Task list, *Arrange it*, pick a bed and room class. If the patient moves later, the old bed's clean is booked on its own. Then, as **Ward Nurse**, open Discharges: steps unlock in order; the pharmacist's step gates the bed release.
6. **Administrator**: open the patient's profile and timeline, pause an agent, then read the audit log of everything above.

### Try the T2 flow

```bash
# Sign in, then ask the Pharmacy Agent for a dose. This only creates a pending approval.
TOKEN=$(curl -s localhost:8000/api/auth/login -H 'content-type: application/json' -d '{"username":"admin","password":"admin","work_type":"admin"}' | python -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -X POST localhost:8000/api/agents/pharmacy_agent/tools/pharmacy.suggest_dose -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"args":{"patient_id":3,"drug_name":"Vancomycin"}}'
```

Sign in as an **ED Physician** in the UI and approve it. Approving creates a "Give Vancomycin" task for the Ward Nurse and writes the audit log. Try `"patient_id":1, "drug_name":"Amoxicillin"` to see the penicillin allergy block.

### Tests

```bash
cd api && pytest        # autonomy tests use postgresql://heal:heal@localhost:5432/heal_test
```

Create the test database once: `docker compose exec db createdb -U heal heal_test`.

### Layout

Like VS Code: open the account menu (top right) and use **Panels** to show or hide the left, bottom and right panels. **Customise** in the same menu has ready-made layouts and moves navigation, Chat and the jobs panel (team jobs, documents to sign, activity) between left, bottom and right. Side panels open at the golden share of the window (page : panel = φ : 1, so Chat is about 458px at 1440). Drag an edge to resize; it snaps back to that size within 14px, and double-clicking the handle restores it. On phones and tablets Chat and the jobs panel slide over the page. Shortcuts: Ctrl/Cmd+B navigation, Ctrl/Cmd+J panel, Ctrl/Cmd+Alt+B Chat, Ctrl/Cmd+K search, **/** help. Saved per person in the browser.

**Customise** also sets the accent colour, text size, spacing, menu width, coloured or plain icons, and full or calm motion (`web/lib/prefs.ts`, written as `data-*` on `<html>`).

## Useful endpoints

Everything under `/api` except `/api/auth/login` needs `Authorization: Bearer <token>`. Who acted is taken from the session, never from the request body.

- `POST /api/auth/login` (optional `work_type`), `POST /api/auth/work-type` pick or switch work type, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/password`
- `GET /api/me/agent` your own agent: its team, every tool with tier, approver, parameters and how often it has worked for you
- `GET /api/notes?status=draft` documents your agent drafted for you, `POST /api/notes/{id}/sign` read, edit, sign
- `GET|POST /api/users`, `PATCH /api/users/{id}` staff accounts (administrators)
- `POST /api/liaison/threads`, `GET /api/liaison/threads/{id}`, `POST /api/liaison/threads/{id}/messages` Chat (messages take optional `attachments`), `POST /api/liaison/extract` reads a base64 file to text, `GET /api/liaison/activity` what this person asked Chat to do (the Activity page)
- `GET /api/activity` the Log; `GET /api/audit` the full audit log (administrators only)
- `PUT /api/auth/me/agent` returns 403: every agent is Olive
- `GET /api/encounters/{id}/folder` the case folder tree
- `GET /health` liveness, `GET /health/ready` database and LLM status
- `GET /api/manifests`, `GET /api/manifests/{role}`
- `GET /api/patients`, `/api/encounters`, `/api/beds`, `/api/tasks`, `/api/formulary`
- `GET /api/patients/{id}/timeline` everything that happened to a patient, linked updates included
- `GET /api/formulary/{drug}/dose?patient_id=` read-only dose preview
- `GET /api/approvals?status=pending&role=`, `POST /api/approvals/{id}/approve|reject`
- `POST /api/agents/{agent}/tools/{tool}` run an agent tool through the tier guard
- `POST /api/patients` register a walk-in (creates an ED encounter)
- `POST /api/encounters/{id}/vitals` record vitals
- `POST /api/tasks` quick add (T1, audited), to your own team or another
- `PATCH /api/tasks/{id}` move a task (finishing one unblocks the tasks waiting on it), or edit `title`, `priority`, `due_at`, `note`, `steps`; `starred` and `my_day` are per person
- `GET|POST /api/tasks/{id}/fulfil` the receiving team's *Arrange it* form, and saving it (applies the choices to the stay and beds, then sets off the linked updates)
- `PATCH /api/beds/{id}` put in, hold, release, move, mark clean, send for cleaning, out of service
- `GET /api/stay/forms`, `PATCH /api/encounters/{id}/stay`, `PATCH /api/patients/{id}/profile` room, diet, care and extras; front-desk details
- `POST /api/encounters/{id}/triage`, `/discharge-plan`, `/handover` the nurse's level, the discharge plan and the signed handover
- `POST /api/approvals/{id}/verify` pharmacist verification, `POST /api/approvals/{id}/query` send an order back to the prescriber, `POST /api/approvals/{id}/report` radiologist sign-off
- `PATCH /api/agents/{agent}` pause or resume an agent

## Deploy to Railway

One Railway project with three services, all from this repo:

1. **Postgres**: add the Railway Postgres plugin.
2. **api**: root directory `api`. Variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `DEEPSEEK_API_KEY` (optional). `api/railway.json` runs the seed before each deploy (`--if-empty`, so it never wipes data) and checks `/health`.
3. **web**: root directory `web`. Variable: `API_URL=https://<your api service domain>`. The browser only talks to the web service, which forwards `/api/heal/*` to the API, so no CORS setup is needed.

After the first deploy, sign in with admin / admin and change the password straight away.

Never paste the DeepSeek key into chat or commit it. Put it only in Railway variables or your local `.env`.
