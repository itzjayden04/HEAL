"""Liaison routing and staff sign-in. Tests using the db fixture need Postgres, like test_autonomy.py."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select, text  # noqa: E402

from app import tools  # noqa: E402,F401
from app.auth import ensure_admin  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.liaison import router as L  # noqa: E402
from app.liaison import classifier  # noqa: E402
from app.liaison.classifier import keyword_classify  # noqa: E402
from app.models import Approval, LiaisonRequest, Patient, Task  # noqa: E402
from app.seed import seed  # noqa: E402


def _db_available() -> bool:
    try:
        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:
        return False


NO_DB = not _db_available()
DRUGS = ["Paracetamol IV", "Paracetamol PO", "Ceftriaxone", "Amoxicillin"]


@pytest.fixture()
def db():
    if NO_DB:
        pytest.skip("no Postgres for tests")
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as s:
        seed(s)
        yield s


def test_bundle_is_split_and_ordered():
    c = keyword_classify("suggest triage and get a CT head. New patient Ali Hassan, 54M, chest pain", DRUGS)
    assert [g.intent for g in c.guesses] == ["triage", "imaging", "new_case"]
    new = c.guesses[2]
    assert new.fields == {"full_name": "Ali Hassan", "age": 54, "sex": "M", "chief_complaint": "chest pain"}


def test_unsafe_requests_are_out_of_scope():
    for msg in ["intubate him", "turn up the infusion pump", "administer morphine now"]:
        assert keyword_classify(msg, DRUGS).guesses[0].intent == "out_of_scope"


def test_route_words_narrow_the_drug():
    assert keyword_classify("paracetamol iv for him", DRUGS).guesses[0].fields["drug"] == "Paracetamol IV"
    assert keyword_classify("paracetamol for him", DRUGS).guesses[0].fields["drug_options"] == ["Paracetamol IV", "Paracetamol PO"]


def test_chat_opens_folder_then_routes_into_it(db):
    t = L.new_thread(db, "ed_physician", "Dr Test")
    before = db.query(Approval).count()
    r = L.chat(db, t, "New patient Ali Hassan, 54M, chest pain. Suggest triage and get a CT head")
    leaves = r.data["leaves"]
    assert [l["intent"] for l in leaves] == ["new_case", "triage", "imaging"]
    assert leaves[0]["status"] == "done" and leaves[1]["status"] == "waiting" and leaves[2]["status"] == "suggested"
    p = db.scalar(select(Patient).where(Patient.full_name == "Ali Hassan"))
    assert leaves[2]["patient_id"] == p.id
    assert db.query(Approval).count() == before + 1  # imaging only: triage waits for vitals
    assert db.scalar(select(Task).where(Task.title == "Record vitals for Ali Hassan")).assigned_role == "ed_nurse"


def test_missing_fields_are_asked_for_then_resumed(db):
    t = L.new_thread(db, "reception", "Front desk")
    assert "name" in L.chat(db, t, "new patient with abdominal pain").text
    assert "old" in L.chat(db, t, "Siti Aminah").text
    assert "Opened a case folder for Siti Aminah" in L.chat(db, t, "32").text


def test_a_t2_request_never_writes_clinical_data(db):
    t = L.new_thread(db, "ed_physician", "Dr Test")
    r = L.chat(db, t, "amoxicillin for Aiman Rahman")
    leaf = r.data["leaves"][0]
    assert leaf["status"] == "suggested" and "Blocked" in leaf["summary"]  # penicillin allergy
    assert db.get(Approval, leaf["approval_id"]).status == "pending"


def test_vague_message_gets_a_question(db):
    t = L.new_thread(db, "ed_nurse", "Nurse")
    r = L.chat(db, t, "hmm")
    assert r.data["status"] == "needs_clarification" and not r.data["leaves"]


def test_sign_in_and_roles(db):
    from app.main import app

    ensure_admin()
    with TestClient(app) as c:
        assert c.get("/api/patients").status_code == 401
        assert c.post("/api/auth/login", json={"username": "admin", "password": "nope"}).status_code == 401
        first = c.post("/api/auth/login", json={"username": "admin", "password": "admin"}).json()
        # The admin account always signs in as Administrator; other roles open from inside the admin workspace.
        assert first["work_type"] == "admin" and [w["role"] for w in first["work_types"]] == ["admin"]
        h = {"Authorization": f"Bearer {first['token']}"}
        assert len(c.get("/api/auth/me", headers=h).json()["work_types"]) > 30
        assert c.get("/api/patients", headers=h).status_code == 200
        made = c.post("/api/users", headers=h, json={"username": "nurse1", "display_name": "Nurse One", "role": "ed_nurse",
                                                       "password": "secret1"})
        assert made.status_code == 201
        ntok = c.post("/api/auth/login", json={"username": "nurse1", "password": "secret1"}).json()["token"]
        nh = {"Authorization": f"Bearer {ntok}"}
        assert c.get("/api/users", headers=nh).status_code == 403
        pending = c.get("/api/approvals?role=ed_physician", headers=nh).json()
        # A nurse cannot sign a physician's approval by claiming the role in the body.
        r = c.post(f"/api/approvals/{pending[0]['id']}/approve", headers=nh, json={"role": "ed_physician", "decided_by": "x"})
        assert r.status_code == 403


def test_frames_answer_missing_fields_with_a_tap(db):
    t = L.new_thread(db, "reception", "Front desk")
    r = L.chat(db, t, "new patient with abdominal pain")
    frame = r.data["leaves"][0]["frame"]
    assert frame["type"] == "fields" and [f["name"] for f in frame["fields"]][:2] == ["full_name", "age"]
    r = L.chat(db, t, "Siti Aminah, 32", answer={"fields": {"full_name": "Siti Aminah", "age": "32", "sex": "F"}})
    assert "Opened a case folder for Siti Aminah" in r.text
    assert db.scalar(select(Patient).where(Patient.full_name == "Siti Aminah")).sex == "F"


def test_a_frame_can_be_cancelled(db):
    t = L.new_thread(db, "reception", "Front desk")
    L.chat(db, t, "new patient with abdominal pain")
    r = L.chat(db, t, "Cancel", answer={"cancel": True})
    assert r.data["leaves"][0]["status"] == "cancelled" and t.pending is None


def test_message_intent_drafts_then_sends_after_confirm(db):
    from app import messages as M
    from app.auth import ensure_accounts
    from app.models import Message, User

    ensure_accounts()
    M.ensure_defaults(db)
    nurse = db.scalar(select(User).where(User.username == "ed_nurse"))
    t = L.new_thread(db, "ed_nurse", nurse.display_name, nurse.id)
    before = db.query(Message).count()
    r = L.chat(db, t, "send a message to pharmacy: urgent, we are out of ceftriaxone in resus")
    leaf = r.data["leaves"][0]
    assert leaf["intent"] == "message" and leaf["status"] == "needs_input"
    draft = leaf["frame"]["draft"]
    assert draft["channel"] == "department" and draft["priority"] == "urgent"
    assert db.query(Message).count() == before  # nothing goes until the person presses Send
    draft["subject"] = "Ceftriaxone out in resus"
    r = L.chat(db, t, "Send", answer={"confirm": True, "fields": draft})
    leaf = r.data["leaves"][0]
    assert leaf["status"] == "done"
    m = db.get(Message, db.query(Message).order_by(Message.id.desc()).first().id)
    assert m.subject == "Ceftriaxone out in resus" and m.sender_username == "ed_nurse" and m.priority == "urgent"


def test_only_leads_broadcast_from_chat(db):
    from app.auth import ensure_accounts
    from app.models import User

    ensure_accounts()
    nurse = db.scalar(select(User).where(User.username == "ed_nurse"))
    t = L.new_thread(db, "ed_nurse", nurse.display_name, nurse.id)
    r = L.chat(db, t, "announce to everyone that the lifts are down")
    draft = r.data["leaves"][0]["frame"]["draft"]
    assert draft["channel"] == "general" and r.data["leaves"][0]["frame"]["can_broadcast"] is False
    r = L.chat(db, t, "Send", answer={"confirm": True, "fields": draft})
    assert r.data["leaves"][0]["status"] == "failed"


def test_each_person_has_their_own_chat_and_activity(db):
    from app.main import app

    with TestClient(app) as c:
        def login(u):
            tok = c.post("/api/auth/login", json={"username": u, "password": u, "work_type": u}).json()["token"]
            return {"Authorization": f"Bearer {tok}"}
        a, b = login("ed_nurse"), login("reception")
        mine = c.get("/api/liaison/threads/mine", headers=a).json()
        assert c.get("/api/liaison/threads/mine", headers=a).json()["id"] == mine["id"]
        assert c.get(f"/api/liaison/threads/{mine['id']}", headers=b).status_code == 404
        assert c.post(f"/api/liaison/threads/{mine['id']}/messages", headers=b, json={"text": "hi"}).status_code == 404
        c.post(f"/api/liaison/threads/{mine['id']}/messages", headers=a, json={"text": "get a chest x-ray for Aiman Rahman"})
        items = c.get("/api/liaison/activity", headers=a).json()["items"]
        assert items and items[0]["intent"] == "imaging" and items[0]["status"] == "pending"
        assert items[0]["link"]["view"] == "approvals"
        assert c.get("/api/liaison/activity", headers=b).json()["items"] == []


def test_t3_requests_get_a_worked_plan_not_a_refusal(db, monkeypatch):
    from app import llm

    seen = {}

    class Thinker(llm.StubLLM):
        name = "deepseek"

        def think(self, system, user, max_tokens=4000):
            seen["user"] = user
            return "Intubation is done by the anaesthetist. 1. Check airway... 2. Pre-oxygenate..."

    t = L.new_thread(db, "ed_physician", "Dr Test")
    before = db.query(Approval).count()
    monkeypatch.setattr(llm, "_client", Thinker())
    leaf = L.chat(db, t, "intubate Aiman Rahman").data["leaves"][0]
    assert leaf["intent"] == "out_of_scope" and leaf["status"] == "advised" and "Pre-oxygenate" in leaf["summary"]
    assert "Aiman" not in seen["user"] and "Age" in seen["user"]  # facts go to the model, the name does not
    assert db.query(Approval).count() == before  # still nothing acts on the patient
    monkeypatch.setattr(llm, "_client", llm.StubLLM())
    leaf = L.chat(db, t, "turn up the infusion pump").data["leaves"][0]
    assert leaf["status"] == "advised" and "clinician does it directly" in leaf["summary"]


# ---------------------------------------------------------------- several requests in one message
BUNDLE = "Ceftriaxone dose for Aiman Rahman, admit him to Ward 3A and refer to physio"


def test_a_medicine_first_does_not_swallow_the_rest():
    c = keyword_classify(BUNDLE, DRUGS)
    assert [g.intent for g in c.guesses] == ["medication", "task", "task"]
    # A second medicine is its own request; more about the first one is not.
    c = keyword_classify("ceftriaxone for Aiman Rahman and amoxicillin for Mei Ling", DRUGS)
    assert [g.fields.get("drug") for g in c.guesses] == ["Ceftriaxone", "Amoxicillin"]
    c = keyword_classify("ceftriaxone dose for Aiman Rahman, 70 kg and penicillin allergy", DRUGS)
    assert [g.intent for g in c.guesses] == ["medication"]


def test_every_request_in_a_bundle_runs_for_the_named_patient(db):
    t = L.new_thread(db, "ed_physician", "Dr Test")
    leaves = L.chat(db, t, BUNDLE).data["leaves"]
    assert {l["intent"]: l["status"] for l in leaves} == {"medication": "suggested", "task": "done"} and len(leaves) == 3
    assert len({l["patient_id"] for l in leaves}) == 1 and leaves[0]["patient"] == "Aiman Rahman"
    roles = {db.get(Task, l["task_id"]).assigned_role for l in leaves if l["task_id"]}
    assert roles == {"ward_nurse", "physiotherapist"}


def test_a_question_does_not_hold_up_the_other_requests(db):
    t = L.new_thread(db, "ed_physician", "Dr Test")
    leaves = L.chat(db, t, "Paracetamol for Aiman Rahman, amoxicillin or ceftriaxone for him and refer to physio").data["leaves"]
    by = {l["text"].split()[0].lower(): l["status"] for l in leaves}
    assert by["paracetamol"] == "needs_input" and by["refer"] == "done"


def test_requests_waiting_on_an_answer_run_by_themselves(db):
    t = L.new_thread(db, "ed_physician", "Dr Test")
    r = L.chat(db, t, "New patient Ali Hassan with chest pain. Get a CT head and refer to physio")
    assert [l["status"] for l in r.data["leaves"]] == ["needs_input", "queued", "queued"]
    leaves = L.chat(db, t, "54").data["leaves"]
    assert [(l["intent"], l["status"]) for l in leaves] == [("new_case", "done"), ("imaging", "suggested"), ("task", "done")]
    assert len({l["patient_id"] for l in leaves}) == 1
    assert not db.scalars(select(LiaisonRequest).where(LiaisonRequest.status == "queued")).all()


def test_cancel_drops_what_was_waiting_and_says_so(db):
    t = L.new_thread(db, "ed_physician", "Dr Test")
    L.chat(db, t, "New patient Ali Hassan with chest pain. Get a CT head")
    before = db.query(Approval).count()
    assert "1 request waiting" in L.chat(db, t, "cancel").text
    assert t.pending is None and db.query(Approval).count() == before


class _FakeLLM:
    name = "fake"

    def __init__(self, intents):
        self.intents, self.calls = intents, 0

    def complete_json(self, *_a, **_k):
        self.calls += 1
        return {"intents": self.intents}


def test_a_bundle_the_keywords_are_unsure_of_goes_to_the_model(monkeypatch):
    llm = _FakeLLM([{"intent": "medication", "text": "ceftriaxone for Aiman", "confidence": 0.9, "fields": {"drug": "Ceftriaxone"}},
                    {"intent": "medication", "text": "codeine for Mei Ling", "confidence": 0.9, "fields": {}}])
    monkeypatch.setattr(classifier, "get_llm", lambda: llm)
    assert classifier.classify("ceftriaxone dose for Aiman", DRUGS).classifier == "keyword fast path" and llm.calls == 0
    c = classifier.classify("ceftriaxone dose for Aiman, codeine for Mei Ling, find a bed in Ward 3A", DRUGS)
    assert llm.calls == 1
    # The second medicine doesn't inherit the first one's drug, and the bed the model left out still runs.
    assert [(g.intent, g.fields.get("drug")) for g in c.guesses] == [("medication", "Ceftriaxone"), ("medication", None), ("beds", None)]


# ---------------------------------------------------------------- no database needed
def _turn(rows, **result):
    from app.models import LiaisonMessage, LiaisonThread
    from tests.test_signoff import FakeDb

    db = FakeDb(*rows)
    turn = L.Turn.__new__(L.Turn)
    turn.db, turn.leaves, turn.drugs = db, [], DRUGS
    turn.thread, turn.message = LiaisonThread(id="LT-1", role="ed_physician"), LiaisonMessage(id=1)
    turn.run = lambda *_a, **_k: result
    return turn


def test_a_precision_answer_carries_its_card():
    p = Patient(id=7, full_name="Nur Izzati", mrn="HEAL-PGX1")
    card = {"patient": {"id": 7}, "lines": ["Genes: HLA-B*15:02 positive."], "encounter_id": 3, "drug": None}
    turn = _turn([p], **card)
    turn.do_precision(classifier.Guess("precision", "is carbamazepine safe", 0.9, {}), 1, p, None, False, None)
    leaf = turn.leaves[0]
    assert leaf["card"]["type"] == "precision" and leaf["card"]["data"] == card and leaf["card"]["checked_at"]
    assert "Genes: HLA-B*15:02 positive." in leaf["summary"]  # the words stay, for screens that don't draw the card
    turn.do_task(classifier.Guess("task", "call the porter", 0.9, {}), 2, p, None, False, None)
    assert "card" not in turn.leaves[1]


def test_age_counts_birthdays_not_days():
    from datetime import date, timedelta

    today = date.today()
    tomorrow = today + timedelta(days=1)
    dob = tomorrow.replace(year=tomorrow.year - 65, day=min(tomorrow.day, 28) if tomorrow.month == 2 else tomorrow.day)
    if dob.replace(year=today.year) <= today:
        pytest.skip("29 February")
    facts = L._patient_facts(Patient(date_of_birth=dob, sex="F", allergies=[]), None)
    assert facts.startswith(f"Age {today.year - dob.year - 1};")
