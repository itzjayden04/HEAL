"""Shared knowledge base: the library loads, every role is covered, search finds the right section, and every agent's
AI call is grounded in the same library. The pure tests need no database; the API test uses TEST_DATABASE_URL."""

import os

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

import pytest

from app import hospital, knowledge


def test_library_loads_with_sources():
    ix = knowledge.index()
    written = [s for s in ix.sections if not s.doc.startswith("gen-")]
    assert len({s.doc for s in written}) >= 45
    assert len(ix.sections) >= 250
    for s in written:
        assert s.title and s.heading and len(s.text) > 80, s.id
        assert s.sources, f"{s.doc} has no sources"


def test_every_role_has_guidance_written_for_it():
    tagged = {r for s in knowledge.index().sections if not s.doc.startswith("gen-") for r in s.roles}
    missing = [r.role for r in hospital.ROLES if r.role not in tagged]
    assert "all" in tagged and not missing, missing


def test_every_role_tag_is_a_real_role():
    roles = {r.role for r in hospital.ROLES} | {"all"}
    for s in knowledge.index().sections:
        assert set(s.roles) <= roles, (s.doc, set(s.roles) - roles)


@pytest.mark.parametrize("query,doc", [
    ("PPH oxytocin", "obstetrics-midwifery"),
    ("post-partum hemorrhage", "obstetrics-midwifery"),  # American spelling, hyphen
    ("metformin before contrast CT", "radiology-imaging"),
    ("needlestick injury", "infection-prevention"),
    ("DKA insulin rate", "diabetes-emergencies"),
    ("how long can a unit of blood run", "blood-transfusion"),
    ("fasting before op", "surgery-perioperative"),
    ("suicidal patient", "mental-health"),
    ("carbamazepine HLA-B*15:02", "pharmacogenomics"),
    ("warfarin INR high", "anticoagulation-vte"),
    ("baby not breathing at birth", "paediatrics-neonates"),
    ("MRI pacemaker", "radiology-imaging"),
    ("Westgard 2-2s rule", "laboratory"),
    ("guarantee letter insurance", "billing-finance"),
    ("hand-off to the next shift", "handover-isbar"),
])
def test_search_finds_the_right_subject(query, doc):
    found = [h["doc"] for h in knowledge.search(query, 4)]
    assert doc in found, (query, found)


def test_search_ignores_noise():
    assert knowledge.search("the and of", 4) == []
    assert knowledge.search("zzqx flibbertigibbet", 4) == []


def test_generated_sections_follow_the_code():
    docs = {s.doc for s in knowledge.index().sections}
    assert {"gen-departments", "gen-calculators", "gen-pgx"} <= docs
    from app import calc

    assert sum(1 for s in knowledge.index().sections if s.doc == "gen-calculators") == len(calc.CALCS)


def test_ground_adds_passages_and_rules():
    system, used = knowledge.ground("You are a ward assistant.", "NEWS2 score 7 what now", role="ward_nurse")
    assert system.startswith("You are a ward assistant.")
    assert knowledge.GROUND_RULES in system and "[K1]" in system
    assert used and all({"id", "title", "heading", "sources"} <= set(u) for u in used)
    plain, none = knowledge.ground("You are a ward assistant.", "zzqx")
    assert plain == "You are a ward assistant." and none == []


def test_every_agent_shares_the_same_library():
    a = knowledge.search("sepsis hour-1 bundle", 3, "ward_nurse")
    b = knowledge.search("sepsis hour-1 bundle", 3, "porter")
    assert {h["doc"] for h in a} & {h["doc"] for h in b}  # role only breaks ties; nobody gets a different library


def test_drafts_are_grounded(monkeypatch):
    from app import tools

    seen = {}

    class Spy:
        name = "spy"

        def complete(self, system, user, max_tokens=400):
            seen["system"] = system
            return "drafted"

    monkeypatch.setattr(tools, "get_llm", lambda: Spy())
    refs: list = []
    out = tools._draft("You are a ward nurse assistant. Write an ISBAR handover.", "Patient on ward 3, NEWS2 6", "fallback",
                       topic="ISBAR handover deteriorating patient", sources=refs)
    assert out == "drafted"
    assert "[K1]" in seen["system"] and refs


# ---------------------------------------------------------------- API (needs Postgres)
def _db_ok() -> bool:
    try:
        from sqlalchemy import text

        from app.db import engine

        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:  # noqa: BLE001
        return False


@pytest.mark.skipif(not _db_ok(), reason="no Postgres at TEST_DATABASE_URL")
def test_api_every_role_can_search_and_see_it_on_nav():
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app) as client:
        assert client.get("/api/knowledge").status_code == 401
        tok = client.post("/api/auth/login", json={"username": "porter", "password": "porter", "work_type": "porter"}).json()["token"]
        h = {"authorization": f"Bearer {tok}"}
        lib = client.get("/api/knowledge", headers=h).json()
        assert lib["count"] >= 45 and lib["sections"] >= 250
        hits = client.get("/api/knowledge/search", params={"q": "moving a patient on oxygen"}, headers=h).json()
        assert hits and hits[0]["doc"] == "support-services"
        assert client.get("/api/knowledge/sepsis", headers=h).json()["sections"]
        assert client.get("/api/knowledge/nope", headers=h).status_code == 404
        nav = [n["id"] for n in client.get("/api/manifests/porter", headers=h).json()["manifest"]["nav"]]
        assert "knowledge" in nav
