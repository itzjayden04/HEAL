"""The shared knowledge base every agent reads (app/knowledge.py), for staff to browse and search too."""

from fastapi import APIRouter, HTTPException, Query

from app import knowledge

router = APIRouter(tags=["knowledge"])


@router.get("/knowledge")
def library() -> dict:
    """Table of contents: every subject with its section headings, and the size of the library."""
    return {**knowledge.stats(), "documents": knowledge.documents(), "count": knowledge.stats()["documents"]}


@router.get("/knowledge/search")
def search(q: str = Query(..., min_length=2, max_length=300), k: int = Query(6, ge=1, le=20), role: str | None = None) -> list[dict]:
    """The sections an agent would be given for this question, best first."""
    return knowledge.search(q, k, role)


@router.get("/knowledge/{doc}")
def document(doc: str) -> dict:
    d = knowledge.document(doc)
    if d is None:
        raise HTTPException(404, "No such subject in the knowledge base.")
    return d
