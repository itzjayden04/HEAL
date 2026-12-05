"""AI image reads (chest X-ray, children's wrist X-ray). Read only: results come back to the person who asked.
Filing a pre-read for sign-off goes through the T2 tool `radiology.ai_preread`."""

import base64
import binascii

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import audit, imaging_ai
from app.auth import actor
from app.db import get_db

router = APIRouter(tags=["imaging"])

MAX_BYTES = 15 * 1024 * 1024
# Work types whose assistant has an image read feature, plus the administrator.
READERS = {"ed_physician", "radiologist", "orthopaedic", "admin"}


class ImageIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    data: str = Field(min_length=1, max_length=MAX_BYTES * 4 // 3 + 64)  # base64, optionally a data: URL


class ReadIn(BaseModel):
    kind: str = Field(pattern="^(chest|wrist)$")
    images: list[ImageIn] = Field(min_length=1, max_length=4)


@router.get("/imaging/status")
def imaging_status():
    return imaging_ai.status()


@router.post("/imaging/read")
async def read_images(body: ReadIn, db: Session = Depends(get_db)):
    """Read up to 4 images per call (the app sends a folder in batches). Nothing is stored; the read is logged."""
    who, role = actor()
    if role not in READERS:
        raise HTTPException(403, "Image reads are for the ED, radiology and orthopaedics.")
    fn = imaging_ai.read_chest if body.kind == "chest" else imaging_ai.read_wrist
    out = []
    for img in body.images:
        raw = img.data.split(",", 1)[1] if img.data.startswith("data:") else img.data
        try:
            data = base64.b64decode(raw, validate=True)
        except (binascii.Error, ValueError):
            out.append({"name": img.name, "error": "That file didn't upload properly."})
            continue
        try:
            r = await run_in_threadpool(fn, data)
            out.append({"name": img.name, **r})
        except imaging_ai.ImagingUnavailable as e:
            raise HTTPException(503, str(e))
        except ValueError as e:
            out.append({"name": img.name, "error": str(e)})
    audit.record(db, actor=who, actor_type="human", role=role, action=f"imaging.ai_read.{body.kind}", tier="T0",
                 details={"images": len(body.images), "flagged": sum(1 for r in out if r.get("findings"))})
    db.commit()
    return {"kind": body.kind, "results": out}
