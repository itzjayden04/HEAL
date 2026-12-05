"""Role sign-in, one account per role, admin-only passwords and staff statistics. Needs Postgres like test_autonomy.py."""

import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select, text  # noqa: E402

from app import hospital, tools  # noqa: E402,F401
from app.auth import ensure_accounts  # noqa: E402
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import AuditLog, User  # noqa: E402
from app.seed import seed  # noqa: E402


def _db_available() -> bool:
    try:
        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_available(), reason="no Postgres for tests")


@pytest.fixture()
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as s:
        seed(s)
        hospital.sync(s)
    ensure_accounts()
    from app.main import app

    with TestClient(app) as c:
        yield c


def _login(c, username, password, work_type):
    return c.post("/api/auth/login", json={"username": username, "password": password, "work_type": work_type})


def _h(r):
    return {"Authorization": f"Bearer {r.json()['token']}"}


def test_one_account_per_role_with_role_as_password(client):
    with SessionLocal() as s:
        names = set(s.scalars(select(User.username)))
    assert {r.role for r in hospital.ROLES} <= names
    assert ensure_accounts() == 0, "running again creates nothing"
    for role in ("admin", "midwife", "icu_nurse", "surgeon"):
        r = _login(client, role, role, role)
        assert r.status_code == 200 and r.json()["work_type"] == role
    roles = client.get("/api/auth/roles").json()
    assert roles[0]["role"] == "admin" and len(roles) == len(hospital.ROLES)


def test_staff_reach_only_their_own_role(client):
    assert _login(client, "midwife", "midwife", "surgeon").status_code == 403
    h = _h(_login(client, "midwife", "midwife", "midwife"))
    assert client.post("/api/auth/work-type", headers=h, json={"work_type": "surgeon"}).status_code == 403
    assert client.get("/api/manifests/midwife", headers=h).status_code == 200
    assert client.get("/api/manifests/surgeon", headers=h).status_code == 403
    assert client.get("/api/users", headers=h).status_code == 403
    assert client.get("/api/staff/stats", headers=h).status_code == 403
    assert client.post("/api/patients", headers=h, json={"full_name": "A B", "date_of_birth": "1990-01-01", "sex": "F",
                                                          "chief_complaint": "x"}).status_code == 403
    # Staff cannot change their own password.
    assert client.post("/api/auth/password", headers=h, json={"current": "midwife", "new": "other1"}).status_code == 403


def test_admin_signs_in_only_as_admin_and_opens_roles_from_the_admin_workspace(client):
    # The admin account can't use another role's sign-in, even with the right password.
    assert _login(client, "admin", "admin", "surgeon").status_code == 403
    h = _h(_login(client, "admin", "admin", "admin"))
    # No peeking at another workspace without opening it from the admin workspace.
    assert client.get("/api/manifests/surgeon", headers=h).status_code == 403
    assert client.post("/api/auth/work-type", headers=h, json={"work_type": "surgeon"}).status_code == 200
    assert client.get("/api/manifests/surgeon", headers=h).status_code == 200
    # From another role's workspace, the way to a third role is back through admin.
    assert client.post("/api/auth/work-type", headers=h, json={"work_type": "pharmacist"}).status_code == 409
    assert client.post("/api/auth/work-type", headers=h, json={"work_type": "admin"}).status_code == 200


def test_admin_covers_the_front_desk(client):
    h = _h(_login(client, "admin", "admin", "admin"))
    nav = [n["id"] for n in client.get("/api/manifests/admin", headers=h).json()["manifest"]["nav"]]
    assert {"governance", "staff", "front-desk"} <= set(nav)
    r = client.post("/api/patients", headers=h, json={"full_name": "Walk In", "date_of_birth": "1990-01-01", "sex": "M",
                                                        "chief_complaint": "cough"})
    assert r.status_code == 201, r.text
    assert client.post("/api/auth/work-type", headers=h, json={"work_type": "pharmacist"}).status_code == 200


def test_admin_sets_and_reads_passwords_and_it_is_audited(client):
    h = _h(_login(client, "admin", "admin", "admin"))
    users = {u["username"]: u for u in client.get("/api/users", headers=h).json()}
    mid = users["midwife"]["id"]
    assert client.get(f"/api/users/{mid}/password", headers=h).json()["password"] == "midwife"
    staff = _h(_login(client, "midwife", "midwife", "midwife"))
    assert client.patch(f"/api/users/{mid}", headers=h, json={"password": "labour9"}).status_code == 200
    assert client.get("/api/auth/me", headers=staff).status_code == 401, "a new password ends their sessions"
    assert client.get(f"/api/users/{mid}/password", headers=h).json()["password"] == "labour9"
    assert _login(client, "midwife", "midwife", "midwife").status_code == 401
    assert _login(client, "midwife", "labour9", "midwife").status_code == 200
    with SessionLocal() as s:
        actions = [e.action for e in s.scalars(select(AuditLog).where(AuditLog.entity == "user", AuditLog.entity_id == mid))]
    assert actions.count("user.password_viewed") == 2 and "user.password_set" in actions
    with SessionLocal() as s:
        assert "labour9" not in s.get(User, mid).password_enc, "stored encrypted"


def test_staff_stats(client):
    _login(client, "surgeon", "surgeon", "surgeon")
    h = _h(_login(client, "admin", "admin", "admin"))
    st = client.get("/api/staff/stats", headers=h).json()
    assert st["totals"]["online"] >= 2
    row = next(u for u in st["users"] if u["username"] == "surgeon")
    assert row["online"] and row["sign_ins_7d"] == 1


def test_audit_log_is_admin_only_and_everyone_has_an_activity_log(client):
    nurse = _h(_login(client, "ward_nurse", "ward_nurse", "ward_nurse"))
    admin = _h(_login(client, "admin", "admin", "admin"))
    assert client.get("/api/audit", headers=nurse).status_code == 403
    assert client.get("/api/audit", headers=admin).status_code == 200
    nav = [n["id"] for n in client.get("/api/manifests/ward_nurse", headers=nurse).json()["manifest"]["nav"]]
    assert "activity" in nav and "audit" not in nav
    admin_nav = [n["id"] for n in client.get("/api/manifests/admin", headers=admin).json()["manifest"]["nav"]]
    assert {"activity", "audit"} <= set(admin_nav)
    client.put("/api/auth/me/agent", headers=nurse, json={"agent_name": "Mochi", "agent_avatar": "cat"})
    mine = client.get("/api/activity", headers=nurse).json()
    assert any(e["action"] == "agent.personalised" for e in mine)
    assert all(e["role"] in (None, "ward_nurse") or e["actor_type"] == "agent" or e["entity"] == "task" for e in mine)
    assert len(client.get("/api/activity", headers=admin).json()) >= len(mine)


def test_people_name_their_own_agent_or_get_the_default(client):
    h = _h(_login(client, "midwife", "midwife", "midwife"))
    assert client.get("/api/auth/me", headers=h).json()["agent_name"] is None
    r = client.put("/api/auth/me/agent", headers=h, json={"agent_name": "  Bubbles ", "agent_avatar": "penguin"})
    assert r.status_code == 200 and r.json() == {"agent_name": "Bubbles", "agent_avatar": "penguin"}
    me = client.get("/api/auth/me", headers=h).json()
    assert (me["agent_name"], me["agent_avatar"]) == ("Bubbles", "penguin")
    assert client.put("/api/auth/me/agent", headers=h, json={"agent_avatar": "dragon"}).status_code == 422
    client.put("/api/auth/me/agent", headers=h, json={"agent_name": "", "agent_avatar": None})
    assert client.get("/api/auth/me", headers=h).json()["agent_name"] is None
