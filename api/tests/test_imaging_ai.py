"""Real image models: chest X-ray (shipped) and children's wrist X-ray (downloaded once). Suggest-only filing."""

import base64
import os
from pathlib import Path

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from sqlalchemy import select, text  # noqa: E402

from app import imaging_ai, tools  # noqa: E402,F401
from app.autonomy import REGISTRY  # noqa: E402

FIX = Path(__file__).parent / "fixtures"
pytest.importorskip("onnxruntime")


def test_chest_model_reads_a_film():
    r = imaging_ai.read_chest((FIX / "chest-xray-sample.png").read_bytes())
    assert r["findings"], "the NIH sample film has findings above threshold"
    top = r["findings"][0]
    assert top["confidence"] >= 0.5 and top["level"] in ("likely", "possible")
    ranks = [f["rank"] for f in r["findings"]]
    assert ranks == sorted(ranks)  # most urgent first
    assert "TorchXRayVision" in r["basis"]


def test_bad_file_is_refused():
    with pytest.raises(ValueError):
        imaging_ai.read_chest(b"not an image")


def _wrist_ready() -> bool:
    try:
        imaging_ai._session("wrist")
        return True
    except imaging_ai.ImagingUnavailable:
        return False


@pytest.mark.skipif(not _wrist_ready(), reason="wrist model not downloadable here")
def test_wrist_model_boxes_are_normalised():
    import io

    from PIL import Image, ImageDraw

    im = Image.new("L", (300, 600), 20)
    ImageDraw.Draw(im).rectangle((120, 80, 180, 560), fill=200)  # a bone-like bar
    buf = io.BytesIO()
    im.save(buf, "PNG")
    r = imaging_ai.read_wrist(buf.getvalue(), min_score=0.05)
    assert r["size"][0] > 0
    for f in r["findings"]:
        x0, y0, x1, y1 = f["box"]
        assert 0 <= x0 < x1 <= 1.01 and 0 <= y0 < y1 <= 1.01
        assert f["label"] != "Text marker"


def test_preread_is_suggest_only():
    spec = REGISTRY["radiology.ai_preread"]
    assert spec.tier == "T2" and spec.approver_role == "radiologist"


# ---------------------------------------------------------------- through the API (Postgres)
from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import Approval, ClinicalNote, Encounter  # noqa: E402


def _db() -> bool:
    try:
        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:
        return False


@pytest.mark.skipif(not _db(), reason="no Postgres for tests")
def test_read_then_file_for_the_radiologist():
    from fastapi.testclient import TestClient

    from app.auth import ensure_accounts
    from app.main import app
    from app.seed import seed

    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        seed(db)
    ensure_accounts()
    img = base64.b64encode((FIX / "chest-xray-sample.png").read_bytes()).decode()

    def login(c, role):
        t = c.post("/api/auth/login", json={"username": role, "password": role, "work_type": role}).json()["token"]
        return {"Authorization": f"Bearer {t}"}

    with TestClient(app) as c:
        nurse = login(c, "ward_nurse")
        assert c.post("/api/imaging/read", headers=nurse, json={"kind": "chest", "images": [{"name": "a.png", "data": img}]}).status_code == 403
        doc = login(c, "ed_physician")
        r = c.post("/api/imaging/read", headers=doc, json={"kind": "chest", "images": [{"name": "a.png", "data": img},
                                                                                         {"name": "b.png", "data": "bm90IGFuIGltYWdl"}]})
        assert r.status_code == 200, r.text
        res = r.json()["results"]
        assert res[0]["findings"] and "error" in res[1]
        with SessionLocal() as db:
            enc = db.scalar(select(Encounter).where(Encounter.department == "ed"))
        r = c.post("/api/agents/ed_scribe/tools/radiology.ai_preread", headers=doc,
                   json={"args": {"encounter_id": enc.id, "study": "Chest X-ray a.png", "findings": res[0]["summary"]}})
        assert r.status_code == 200, r.text
        aid = r.json()["result"]["approval_id"]
        rad = login(c, "radiologist")
        assert c.post(f"/api/approvals/{aid}/approve", headers=doc, json={}).status_code == 403  # only the radiologist signs
        assert c.post(f"/api/approvals/{aid}/approve", headers=rad, json={}).status_code == 200
        with SessionLocal() as db:
            assert db.get(Approval, aid).status == "approved"
            n = db.scalar(select(ClinicalNote).where(ClinicalNote.kind == "ai_preread"))
            assert n.status == "signed" and n.department == "radiology" and "not a signed report" in n.body
