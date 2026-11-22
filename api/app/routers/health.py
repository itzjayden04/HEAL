from fastapi import APIRouter
from sqlalchemy import text

from app.db import engine
from app.llm import get_llm

router = APIRouter(tags=["health"])


@router.get("/health")
def health() -> dict:
    """Liveness: the process is up. Railway's healthcheck uses this."""
    return {"status": "ok"}


@router.get("/health/ready")
def ready() -> dict:
    """Readiness: database reachable, and which LLM is active."""
    db_ok = True
    try:
        with engine.connect() as conn:
            conn.execute(text("select 1"))
    except Exception:
        db_ok = False
    return {"status": "ok" if db_ok else "degraded", "database": db_ok, "llm": get_llm().name}
