# HEAL

A unified, role-based, multi-agent hospital operating layer. Built for the Slay Hack hackathon.

One shared shell for the whole hospital: **41 work types** across doctors, nursing, diagnostics, pharmacy and allied health, and operations, each with **its own agent** holding the tools that job uses every day (123 tools in all). Staff sign in with a username and password, then pick a work type; a person can hold several (for example Physician and Clinic Doctor). The work type decides the workspace, the agent and what the person can sign.

Every department, work type, agent and tool is defined in one file, `api/app/hospital.py`, and synced into the database on every start, so a deploy brings new ones without reseeding. Most tools are one line there, built from four kinds in `api/app/kit.py`: **note** (drafts a patient document a human signs), **doc** (team paperwork such as an incident report), **request** (a job sent to another team's inbox) and **suggest** (a clinical suggestion a named human must approve). A **Liaison** agent coordinates hand-offs between departments. Every agent tool has an **autonomy tier**:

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
  app/liaison/       Liaison chat: intent catalogue, classifier (keywords + DeepSeek JSON), router
  app/seed.py        Sample records (patients, beds, formulary, agents, role manifests)
  tests/             pytest
web/     Next.js 15 + Tailwind 4 frontend
  app/globals.css         Design tokens: colours, type scale, tier and triage colours (restyle here)
  app/login/              Sign-in (username and password)
  components/ui.tsx       Design system: buttons, cards, tier badges, triage pills, tabs, empty states
  components/clinical.tsx Patient line, vitals grid, agent suggestion card
  components/overlay.tsx  Menus and sheets (iOS-style popovers and side or bottom sheets)
  components/shell/       Header with the status island, sidebar, Liaison chat panel
  components/views/       One file per area (ed, ward, pharmacy, radiology, reception, admin, common)
  lib/store.tsx           One shared, auto-refreshing snapshot of the hospital for every screen
design/  Google Stitch prompts, and the Stitch exports the UI was built from (design/stitch/)
```

### UI notes for tweaking

- Every colour, font size and shadow is a token in `web/app/globals.css`. Change it there, not in screens.
- Icons are [Material Symbols](https://fonts.google.com/icons) (self-hosted from npm). Use `<Icon name="..." />`.
- Screens live behind the URL hash, so you can link straight to one: `/#ed-board`, `/#patient/3`, `/#approvals/2`.
- Amber always means "a human must approve", blue means "an agent did this on its own". Keep it that way.
- Light and dark mode: colours are `--c-*` variables on `:root` and `:root[data-theme="dark"]`. Use the `dark:` variant for one-off tweaks.
- The **status island** in the header shows the most urgent thing (safety block, sign-offs, tasks) and opens into rings plus everything that needs you. Add new alerts in `components/shell/notifications.ts`.
- `Stat` takes `ring={0..1}` for a progress ring; `IconTile` gives the coloured iOS-style symbol tiles.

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
- **Administrator** sees everything: every role's page (account menu, *Open a role's page*), **Staff** (accounts, activity statistics, who is signed in), the **Front desk** as a fallback, agent governance and the audit log.
- **Passwords** are set only by the administrator; staff cannot change their own. The administrator can read a staff member's current password on the Staff page (hidden until asked, and every look is written to the audit log). That copy is encrypted with `SECRET_KEY`; set it on Railway (any long random string).

Around the app: the **dynamic island** at the top tracks live progress for your role (the job you started, rings for your shift, what needs you), **/** opens help and quick jump, **(i)** buttons explain jargon, and a toast confirms each action.

### Liaison chat

Open the Liaison panel and type what you need, several things at once if you like:

> New patient Ali Hassan, 54M, chest pain. Suggest triage and get a CT head

Liaison (ideas from MyTadbir's intent router):
1. **Classifies** each part to an intent and department (keyword lexicon first; DeepSeek JSON when a key is set and the keywords aren't sure). Model output is checked against the catalogue and the formulary.
2. **Splits** bundles into separate requests (`LX-YY-000001`), and **orders** them: open the case folder first, triage before orders.
3. **Scores confidence**: below 50% it asks one question; 50 to 75% it routes but flags it, and confirms before any write.
4. **Asks instead of guessing**: missing name, age, drug or study, or an ambiguous patient, and resumes when you answer.
5. **Keeps context**: "paracetamol for him" means the patient you were just talking about.
6. Runs every request through the same tier guard as everything else. Anything that acts on a patient or a machine is refused.

**Files and voice.** The paperclip (or drag and drop, or paste) attaches up to 3 PDFs, images or text files, 10 MB each. The API reads them to text only, nothing looks at the picture itself: `pypdf` for a PDF's text layer, Tesseract OCR (English and Malay) for images and for scanned PDF pages (rendered with `pypdfium2`). DeepSeek then answers from that text, and if you asked for something HEAL can do ("open a case for this patient"), Liaison routes it like a typed message, through the same tiers. Follow-up questions use the last file sent. The mic button uses the browser's own speech-to-text (Chrome, Edge, Safari) and puts the words in the message box to check before sending. On Railway, `api/railpack.json` installs Tesseract; locally run `apt install tesseract-ocr tesseract-ocr-msa` or `brew install tesseract tesseract-lang`. Without it, PDFs with text still work and images say OCR isn't installed.

### Shared knowledge base (RAG)

Every agent reads the same reference library before it answers or drafts: `api/knowledge/` holds 49 written guides (emergency care, wards, ICU, maternity, children, pharmacy, diagnostics, infection control, operations, records and HEAL's own rules), each split into sections and naming its sources, and `api/app/knowledge.py` adds sections built from code at start (who does what from `hospital.py`, every calculator's published basis from `calc.py`, the CPIC gene rules from `pgx.py`). Search is BM25 in process, with abbreviations and British/American spellings folded (PPH, post-partum hemorrhage), so it needs no extra service. The best sections go into every AI call (drafts, dose and triage rationales, the doctor's second opinion, Liaison answers and plans) as reference, never as patient facts, and Liaison lists the sections it used under each answer. Without a DeepSeek key, Liaison answers general questions by quoting the best section. Staff browse and search the same library on the **Knowledge** page. To add or correct guidance, edit a Markdown file and restart: nothing is retrained.

Each request is filed into the patient's **case folder** (the visit is the folder, document types are branches, items are leaves), shown on the patient page.

### Walkthrough (about 3 minutes, as admin using *Open a role's page*, or sign in as each role)

1. **Reception**: register a walk-in. They join the triage queue.
2. **ED Nurse**: open them in Triage, record vitals, press *Suggest triage level*, approve the level.
3. **ED Physician**: approve the CT head and the paracetamol dose. The amoxicillin suggestion is blocked by the penicillin allergy and cannot be approved.
4. **Pharmacist**: verify the paracetamol order. **Radiologist**: open the CT, sign the report (human only).
5. **Ward Nurse**: Discharges. Steps unlock in order; the pharmacist's step gates the bed release.
6. **Administrator**: pause an agent, then read the audit log of everything above.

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

Like VS Code: the three buttons at the top right show or hide the navigation, the bottom panel (team jobs, documents to sign, activity) and Liaison. The layout menu moves navigation left or right and docks Liaison left, right or at the bottom. Panels resize by dragging their edge. Shortcuts: Ctrl/Cmd+B navigation, Ctrl/Cmd+J panel, Ctrl/Cmd+Alt+B Liaison. Saved per person in the browser.

## Useful endpoints

Everything under `/api` except `/api/auth/login` needs `Authorization: Bearer <token>`. Who acted is taken from the session, never from the request body.

- `POST /api/auth/login` (optional `work_type`), `POST /api/auth/work-type` pick or switch work type, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/password`
- `GET /api/me/agent` your own agent: its team, every tool with tier, approver, parameters and how often it has worked for you
- `GET /api/notes?status=draft` documents your agent drafted for you, `POST /api/notes/{id}/sign` read, edit, sign
- `GET|POST /api/users`, `PATCH /api/users/{id}` staff accounts (administrators)
- `POST /api/liaison/threads`, `GET /api/liaison/threads/{id}`, `POST /api/liaison/threads/{id}/messages` Liaison chat (messages take optional `attachments`), `POST /api/liaison/extract` reads a base64 file to text
- `GET /api/encounters/{id}/folder` the case folder tree
- `GET /health` liveness, `GET /health/ready` database and LLM status
- `GET /api/manifests`, `GET /api/manifests/{role}`
- `GET /api/patients`, `/api/encounters`, `/api/beds`, `/api/tasks`, `/api/formulary`, `/api/audit`
- `GET /api/formulary/{drug}/dose?patient_id=` read-only dose preview
- `GET /api/approvals?status=pending&role=`, `POST /api/approvals/{id}/approve|reject`
- `POST /api/agents/{agent}/tools/{tool}` run an agent tool through the tier guard
- `POST /api/patients` register a walk-in (creates an ED encounter)
- `POST /api/encounters/{id}/vitals` record vitals
- `PATCH /api/tasks/{id}` move a task; finishing one unblocks the tasks waiting on it
- `POST /api/approvals/{id}/verify` pharmacist verification, `POST /api/approvals/{id}/report` radiologist sign-off
- `PATCH /api/agents/{agent}` pause or resume an agent

## Deploy to Railway

One Railway project with three services, all from this repo:

1. **Postgres**: add the Railway Postgres plugin.
2. **api**: root directory `api`. Variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `DEEPSEEK_API_KEY` (optional). `api/railway.json` runs the seed before each deploy (`--if-empty`, so it never wipes data) and checks `/health`.
3. **web**: root directory `web`. Variable: `API_URL=https://<your api service domain>`. The browser only talks to the web service, which forwards `/api/heal/*` to the API, so no CORS setup is needed.

After the first deploy, sign in with admin / admin and change the password straight away.

Never paste the DeepSeek key into chat or commit it. Put it only in Railway variables or your local `.env`.
