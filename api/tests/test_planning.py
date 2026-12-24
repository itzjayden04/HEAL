"""The shift planner and clinic appointments: rest rules, who may plan, clashes, and each step of an appointment."""

import os
from datetime import date, datetime, timedelta, timezone

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from app import rota  # noqa: E402
from tests.test_messages import _as, client  # noqa: E402,F401

MON = date(2031, 3, 3)  # a Monday far from the sample rota


def test_rest_rules():
    d = lambda n: MON + timedelta(days=n)  # noqa: E731
    assert rota.problem({}, d(0), "day") == (None, True)
    assert rota.problem({d(0): "day"}, d(0), "night")[1] is False
    assert "night shift" in rota.problem({d(0): "night"}, d(1), "day")[0]
    assert "next morning" in rota.problem({d(2): "day"}, d(1), "night")[0]
    assert rota.problem({d(0): "night"}, d(1), "night") == (None, True)
    four = {d(i): "day" for i in range(4)}
    assert rota.problem(four, d(5), "day") == ("Already 48 hours that week", True)
    assert rota.problem(four, d(7), "day") == (None, True), "a new week starts again"


def test_planner(client):  # noqa: F811
    admin, nurse = _as(client, "admin"), _as(client, "ward_nurse")
    assert client.get(f"/api/rota?start={MON}", headers=nurse).status_code == 403
    wk = client.get(f"/api/rota?start={MON + timedelta(days=3)}", headers=admin).json()
    assert wk["start"] == str(MON) and not wk["planned"] and len(wk["cells"]) == 14 * len(rota.GROUPS)
    who = next(p for p in wk["people"] if p["role"] == "ward_nurse")
    put = lambda n, kind, **k: client.post("/api/rota/shifts", headers=admin, json={"user_id": who["id"], "day": str(MON + timedelta(days=n)), "kind": kind, **k})  # noqa: E731
    assert put(0, "night").status_code == 201
    assert put(1, "day", over=True).status_code == 409, "rest after a night can't be overruled"
    for n in (2, 3, 4):
        assert put(n, "day").status_code == 201
    assert put(5, "day").status_code == 409 and put(5, "day", over=True).status_code == 201
    wk = client.get(f"/api/rota?start={MON}", headers=admin).json()
    cell = next(c for c in wk["cells"] if c["day"] == str(MON) and c["kind"] == "night" and c["team"] == "Nursing")
    assert cell["on"] == [who["id"]] and next(p for p in wk["people"] if p["id"] == who["id"])["hours"] == 60
    assert client.put("/api/rota/needs", headers=admin, json={"team": "Nursing", "kind": "night", "need": 4}).status_code == 200
    r = client.post("/api/rota/copy-week", headers=admin, json={"start": str(MON + timedelta(days=7))}).json()
    assert r == {"made": 4, "left": 1}, "the copy keeps to 48 hours"
    assert client.post("/api/rota/copy-week", headers=admin, json={"start": str(MON + timedelta(days=7))}).status_code == 409
    assert client.delete(f"/api/rota/shifts/{who['id']}/{MON}", headers=admin).status_code == 204
    assert client.delete(f"/api/rota/shifts/{who['id']}/{MON}", headers=admin).status_code == 404


def test_sample_rota_keeps_the_rules(client):  # noqa: F811
    wk = client.get(f"/api/rota?start={date.today()}", headers=_as(client, "admin")).json()
    assert wk["planned"] and max(p["hours"] for p in wk["people"]) <= 48
    assert any(len(c["on"]) < c["need"] for c in wk["cells"]) and all(len(c["on"]) <= c["need"] for c in wk["cells"])


def test_appointments(client):  # noqa: F811
    desk, doc, other, nurse = (_as(client, r) for r in ("reception", "clinic_doctor", "surgeon", "ward_nurse"))
    at = (datetime.now(timezone.utc) + timedelta(days=60)).replace(hour=2, minute=0, second=0, microsecond=0)
    span = {"start": (at - timedelta(days=1)).isoformat(), "end": (at + timedelta(days=2)).isoformat()}
    assert client.get("/api/appointments", params=span, headers=nurse).status_code == 403
    docs = client.get("/api/appointments", params=span, headers=desk).json()["doctors"]
    cd = next(d["id"] for d in docs if d["role"] == "clinic_doctor")
    su = next(d["id"] for d in docs if d["role"] == "surgeon")
    pts = {p["mrn"]: p["id"] for p in client.get("/api/patients", headers=desk).json()}
    book = lambda h, m=0, p="HEAL-1017", d=cd, room="Room 1", mins=30: client.post("/api/appointments", headers=h, json={  # noqa: E731
        "patient_id": pts[p], "doctor_id": d, "reason": "Asthma review", "starts_at": (at + timedelta(minutes=m)).isoformat(), "minutes": mins, "room": room})
    a = book(desk).json()
    assert a["status"] == "requested", "the front desk asks, the doctor accepts"
    assert "doctor" in book(desk, 15, "HEAL-1018").json()["detail"]
    assert "patient" in book(desk, 15, d=su, room="Room 2").json()["detail"]
    assert "Room 1" in book(desk, 15, "HEAL-1018", su).json()["detail"]
    assert book(desk, 30, "HEAL-1018").status_code == 201, "back to back is fine"
    assert book(desk, -60 * 24 * 90).status_code == 422
    step = lambda h, **k: client.patch(f"/api/appointments/{a['id']}", headers=h, json=k)  # noqa: E731
    assert step(desk, status="booked").status_code == 403 and step(other, status="booked").status_code == 403
    assert step(doc, status="booked").json()["status"] == "booked"
    assert step(doc, status="missed").status_code == 409
    assert step(desk, starts_at=(at + timedelta(minutes=30)).isoformat()).status_code == 409, "moving checks clashes too"
    assert step(desk, starts_at=(at + timedelta(hours=3)).isoformat()).json()["status"] == "requested", "a new time is asked again"
    step(doc, status="booked")
    got = step(desk, status="arrived").json()
    enc = next(e for e in client.get("/api/encounters", headers=desk).json() if e["id"] == got["encounter_id"])
    assert enc["encounter_type"] == "Outpatient" and enc["department"] == "opd"
    assert step(desk, status="cancelled").status_code == 409
    assert step(doc, status="done").json()["status"] == "done"
    assert all(e["id"] != enc["id"] or e["status"] == "discharged" for e in client.get("/api/encounters", headers=desk).json())
    assert book(doc, 600, "HEAL-1019").json()["status"] == "booked", "a doctor booking their own clinic has accepted"
