from sqlalchemy.orm import Session

from app.models import AuditLog


def record(
    db: Session,
    *,
    actor: str,
    actor_type: str,
    action: str,
    role: str | None = None,
    entity: str | None = None,
    entity_id: int | None = None,
    tier: str | None = None,
    details: dict | None = None,
) -> AuditLog:
    """Append an audit entry. Caller owns the commit so it lands in the same transaction."""
    entry = AuditLog(
        actor=actor,
        actor_type=actor_type,
        role=role,
        action=action,
        entity=entity,
        entity_id=entity_id,
        tier=tier,
        details=details or {},
    )
    db.add(entry)
    return entry
