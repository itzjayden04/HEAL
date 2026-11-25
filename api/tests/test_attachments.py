"""Liaison file input: PDF text, image OCR and text files, then chat over them (offline LLM)."""

import base64
import io
import os

import pytest

os.environ.setdefault("DATABASE_URL", os.environ.get("TEST_DATABASE_URL", "postgresql://heal:heal@localhost:5432/heal_test"))

from app.liaison import attachments as A  # noqa: E402


def _pdf(lines: list[str]) -> bytes:
    """A one-page PDF with a real text layer, written by hand so the test needs no PDF writer."""
    ops = "BT /F1 14 Tf 72 720 Td 18 TL " + " ".join(f"({x}) Tj T*" for x in lines) + " ET"
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
            f"<< /Length {len(ops)} >>\nstream\n{ops}\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offs = io.BytesIO(), []
    out.write(b"%PDF-1.4\n")
    for i, o in enumerate(objs, 1):
        offs.append(out.tell())
        out.write(f"{i} 0 obj\n{o}\nendobj\n".encode())
    xref = out.tell()
    out.write(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    out.write("".join(f"{o:010d} 00000 n \n" for o in offs).encode())
    out.write(f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode())
    return out.getvalue()


def _png(text: str) -> bytes:
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", (900, 140), "white")
    ImageDraw.Draw(img).text((20, 40), text, fill="black", font=ImageFont.load_default(size=44))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def test_kind_and_limits():
    assert A.kind_of("scan.PDF", None) == "pdf" and A.kind_of("x", "image/png") == "image" and A.kind_of("a.txt", "") == "text"
    with pytest.raises(A.UnsupportedFile):
        A.kind_of("macro.docm", "application/vnd.ms-word")
    with pytest.raises(A.UnsupportedFile):
        A.extract("big.txt", "text/plain", b"x" * (A.MAX_BYTES + 1))


def test_pdf_text_layer():
    out = A.extract("referral.pdf", "application/pdf", _pdf(["Referral letter", "Patient: Ali Hassan, 54M", "Allergy: penicillin"]))
    assert out.kind == "pdf" and out.pages == 1 and out.ocr_pages == 0
    assert "Ali Hassan" in out.text and "penicillin" in out.text


def test_broken_pdf_is_a_note_not_a_crash():
    out = A.extract("bad.pdf", "application/pdf", b"%PDF-1.4 not really")
    assert out.text == "" and out.as_dict()["note"]


def test_text_file_is_truncated():
    out = A.extract("notes.txt", "text/plain", ("word " * 6000).encode())
    assert out.truncated and len(out.text) == A.MAX_CHARS


@pytest.mark.skipif(not A.ocr_available(), reason="tesseract not installed")
def test_image_ocr():
    out = A.extract("label.png", "image/png", _png("Paracetamol 1 g IV"))
    assert "paracetamol" in out.text.lower() and out.ocr_pages == 1


# ---------------------------------------------------------------- chat and API (need Postgres)
from sqlalchemy import text  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402


def _db_available() -> bool:
    try:
        with engine.connect() as c:
            c.execute(text("select 1"))
        return True
    except Exception:
        return False


needs_db = pytest.mark.skipif(not _db_available(), reason="no Postgres for tests")


@pytest.fixture()
def db():
    from app import tools  # noqa: F401
    from app.seed import seed

    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as s:
        seed(s)
        yield s


@needs_db
def test_chat_reads_attachment_offline(db, monkeypatch):
    from app import llm
    from app.liaison import router as L

    monkeypatch.setattr(llm, "_client", llm.StubLLM())
    t = L.new_thread(db, "ed_physician", "Dr Test")
    doc = {"name": "referral.pdf", "kind": "pdf", "text": "Referral letter. Patient Ali Hassan, 54M, chest pain since 6am."}
    r = L.chat(db, t, "", [doc])
    assert r.data["status"] == "answered" and "referral.pdf" in r.text and r.data["read"] == ["referral.pdf"]
    assert r.data["leaves"] == []
    # A command with the file still routes through the normal tiers.
    r = L.chat(db, t, "New patient Ali Hassan, 54M, chest pain", [doc])
    assert r.data["leaves"][0]["intent"] == "new_case" and r.data["answer"]


@needs_db
def test_chat_routes_the_request_the_llm_pulls_out(db, monkeypatch):
    from app import llm
    from app.liaison import router as L

    class Fake(llm.StubLLM):
        def complete_json(self, system, user, max_tokens=800):
            assert "Siti Aminah" in user
            return {"answer": "A GP referral for Siti Aminah, 32F, abdominal pain.", "request": "New patient Siti Aminah, 32F, abdominal pain"}

    monkeypatch.setattr(llm, "_client", Fake())
    t = L.new_thread(db, "reception", "Front desk")
    r = L.chat(db, t, "open a case for this patient", [{"name": "gp.jpg", "kind": "image", "text": "GP letter: Siti Aminah 32 F abdominal pain"}])
    assert r.data["leaves"][0]["status"] == "done" and "Siti Aminah" in r.data["leaves"][0]["summary"]
    # Follow-up question without a file uses the one just sent.
    r = L.chat(db, t, "what does the letter say about her?")
    assert r.data.get("answer", "").startswith("A GP referral")


@needs_db
def test_extract_endpoint(db):
    from fastapi.testclient import TestClient

    from app.auth import ensure_admin
    from app.main import app

    ensure_admin()
    with TestClient(app) as c:
        tok = c.post("/api/auth/login", json={"username": "admin", "password": "admin"}).json()["token"]
        h = {"authorization": f"Bearer {tok}"}
        c.post("/api/auth/work-type", headers=h, json={"work_type": "admin"})
        pdf = base64.b64encode(_pdf(["Discharge summary", "Lim Mei Ling"])).decode()
        r = c.post("/api/liaison/extract", headers=h, json={"name": "d.pdf", "mime": "application/pdf", "data": f"data:application/pdf;base64,{pdf}"})
        assert r.status_code == 200 and "Lim Mei Ling" in r.json()["text"]
        assert c.post("/api/liaison/extract", headers=h, json={"name": "x.exe", "data": "AAAA"}).status_code == 415
        assert c.post("/api/liaison/extract", headers=h, json={"name": "a.txt", "data": "!!notbase64"}).status_code == 400
        th = c.post("/api/liaison/threads", headers=h, json={}).json()
        assert c.post(f"/api/liaison/threads/{th['id']}/messages", headers=h, json={"text": " "}).status_code == 422
        r = c.post(f"/api/liaison/threads/{th['id']}/messages", headers=h,
                   json={"text": "", "attachments": [{"name": "d.pdf", "kind": "pdf", "text": "Discharge summary Lim Mei Ling"}]})
        assert r.status_code == 200 and r.json()["reply"]["data"]["read"] == ["d.pdf"]
