# HEAL

A unified, role-based, multi-agent hospital operating layer. Built for the Slay Hack hackathon.

One shared shell. Each staff role gets a **manifest** that decides which panels, tools and AI agents it sees. A **Liaison** agent coordinates hand-offs between departments. Every agent tool has an **autonomy tier**:

| Tier | Meaning | Enforced how |
|------|---------|--------------|
| T0 | Read only | Tool gets a read-only context; may only write `audit_log` |
| T1 | Draft or execute paperwork, logged | Tool gets a session; every call is audited |
| T2 | Suggest only, a human must confirm | Tool gets **no session**, only `propose()`, which inserts into `approvals`. A `before_flush` guard rolls back any write to another table |
| T3 | Out of scope | Cannot be registered as a tool |

Dosing is **deterministic** from the formulary (`api/app/dosing.py`). The LLM only writes the plain-language rationale. HEAL never controls machines. All data is synthetic.

## Layout

```
api/     FastAPI backend (Python 3.12)
  app/models.py      Postgres schema
  app/autonomy.py    Tier enforcement and tool runner
  app/tools.py       Agent tools (T0/T1/T2)
  app/dosing.py      Deterministic dose calculation
  app/llm.py         DeepSeek client, with an offline stub when no key is set
  app/seed.py        Synthetic demo data
  tests/             pytest
web/     Next.js 15 + Tailwind 4 frontend
  app/globals.css    Design tokens (restyle here)
  components/ui.tsx  Shared badges, cards, pills
  components/panels/ One component per panel; registry.tsx maps manifest ids to panels
design/  Google Stitch prompts for every screen
```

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

Open http://localhost:3000 and use the **Role** dropdown at the top to switch between Reception, ED Nurse, ED Physician, Radiologist, Pharmacist and Ward Nurse.

### Try the T2 flow

```bash
# The Pharmacy Agent suggests a dose. This only creates a pending approval.
curl -X POST localhost:8000/api/agents/pharmacy_agent/tools/pharmacy.suggest_dose \
  -H 'content-type: application/json' -d '{"args":{"patient_id":3,"drug_name":"Vancomycin"}}'
```

Switch to **ED Physician** in the UI and approve it. Approving creates a "Give Vancomycin" task for the Ward Nurse and writes the audit log. Try `"patient_id":1, "drug_name":"Amoxicillin"` to see the penicillin allergy block.

### Tests

```bash
cd api && pytest        # autonomy tests use postgresql://heal:heal@localhost:5432/heal_test
```

Create the test database once: `docker compose exec db createdb -U heal heal_test`.

## Useful endpoints

- `GET /health` liveness, `GET /health/ready` database and LLM status
- `GET /api/manifests`, `GET /api/manifests/{role}`
- `GET /api/patients`, `/api/encounters`, `/api/beds`, `/api/tasks`, `/api/formulary`, `/api/audit`
- `GET /api/formulary/{drug}/dose?patient_id=` read-only dose preview
- `GET /api/approvals?status=pending&role=`, `POST /api/approvals/{id}/approve|reject`
- `POST /api/agents/{agent}/tools/{tool}` run an agent tool through the tier guard

## Deploy to Railway

One Railway project with three services, all from this repo:

1. **Postgres**: add the Railway Postgres plugin.
2. **api**: root directory `api`. Variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `DEEPSEEK_API_KEY` (optional). `api/railway.json` runs the seed before each deploy (`--if-empty`, so it never wipes data) and checks `/health`.
3. **web**: root directory `web`. Variable: `API_URL=https://<your api service domain>`. The browser only talks to the web service, which forwards `/api/heal/*` to the API, so no CORS setup is needed.

Never paste the DeepSeek key into chat or commit it. Put it only in Railway variables or your local `.env`.
