"""Autonomy tiers, enforced in code.

    T0  read only
    T1  draft / execute paperwork, every write is logged
    T2  suggest only: the tool can insert into `approvals` and nothing else
    T3  out of scope: never runnable by an agent

How T2 is enforced (two layers):
1. A T2 tool never gets a Session. It gets a `SuggestContext` that can read
   (get / select) and can `propose(...)`, which inserts an Approval row.
2. The session is tagged with a write allow-list and a `before_flush` hook
   rejects any insert, update or delete of another table. So even if a tool
   mutates an object it read, the whole transaction is rolled back.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from sqlalchemy import Select, event
from sqlalchemy.orm import Session

from app import audit
from app.models import Agent, Approval, AuditLog, Tier

TIER_ORDER = {Tier.T0.value: 0, Tier.T1.value: 1, Tier.T2.value: 2, Tier.T3.value: 3}

# Which tables each tier may write. None means unrestricted (T1 paperwork).
WRITE_ALLOWLIST: dict[str, set[type] | None] = {
    Tier.T0.value: {AuditLog},
    Tier.T1.value: None,
    Tier.T2.value: {Approval, AuditLog},
}


class AutonomyViolation(PermissionError):
    pass


@event.listens_for(Session, "before_flush")
def _enforce_write_allowlist(session: Session, flush_context, instances) -> None:  # noqa: ARG001
    allowed: set[type] | None = session.info.get("write_allowlist")
    if allowed is None:
        return
    for kind, objs in (("insert", session.new), ("update", session.dirty), ("delete", session.deleted)):
        for obj in objs:
            if kind == "update" and not session.is_modified(obj):
                continue
            if type(obj) not in allowed:
                raise AutonomyViolation(
                    f"{session.info.get('tier')} tool '{session.info.get('tool')}' tried to {kind} "
                    f"{type(obj).__tablename__}; only {sorted(t.__tablename__ for t in allowed)} are allowed."
                )


@dataclass
class ToolSpec:
    name: str
    tier: str
    fn: Callable[..., Any]
    approver_role: str | None = None


REGISTRY: dict[str, ToolSpec] = {}


def tool(name: str, tier: Tier, approver_role: str | None = None):
    if tier == Tier.T3:
        raise ValueError("T3 actions are out of scope and cannot be registered as agent tools.")
    if tier == Tier.T2 and not approver_role:
        raise ValueError("T2 tools must name the human role that approves them.")

    def wrap(fn):
        REGISTRY[name] = ToolSpec(name=name, tier=tier.value, fn=fn, approver_role=approver_role)
        return fn

    return wrap


class ReadContext:
    """What T0 tools get. Reads only."""

    def __init__(self, db: Session, agent: Agent, spec: ToolSpec, agent_for: str | None = None):
        self._db = db
        self.agent = agent
        self.spec = spec
        self.agent_for = agent_for  # the person this agent is working for, from the session

    def get(self, model: type, ident: Any):
        return self._db.get(model, ident)

    def select(self, stmt: Select):
        if not isinstance(stmt, Select):
            raise AutonomyViolation("Only SELECT statements are allowed here.")
        return self._db.scalars(stmt).all()


class SuggestContext(ReadContext):
    """What T2 tools get: reads, plus `propose`. No session, no way to write clinical data."""

    def approver(self) -> str:
        """Who must sign. Doctor suggestions go to the doctor whose agent made them: a physician's dose
        suggestion waits for that physician, not for the ED. Everything else goes to the named role."""
        from app.auth import _role
        from app.hospital import DOCTOR_ROLES

        role = _role.get()
        if self.spec.approver_role in DOCTOR_ROLES and role in DOCTOR_ROLES:
            return role
        return self.spec.approver_role

    def propose(
        self,
        *,
        action: str,
        payload: dict,
        rationale: str | None = None,
        patient_id: int | None = None,
        encounter_id: int | None = None,
    ) -> Approval:
        approval = Approval(
            patient_id=patient_id,
            encounter_id=encounter_id,
            requested_by_agent=self.agent.name,
            tool=self.spec.name,
            action=action,
            payload=payload,
            rationale=rationale,
            required_role=self.approver(),
            status="pending",
        )
        self._db.add(approval)
        self._db.flush()
        audit.record(
            self._db,
            actor=self.agent.name,
            actor_type="agent",
            action="approval.requested",
            entity="approval",
            entity_id=approval.id,
            tier=Tier.T2.value,
            details={"tool": self.spec.name, "action": action, "patient_id": patient_id},
        )
        return approval


class WriteContext(ReadContext):
    """What T1 paperwork tools get: a real session. Every call is audited by run_tool."""

    @property
    def db(self) -> Session:
        return self._db


def run_tool(db: Session, agent: Agent, tool_name: str, **kwargs) -> Any:
    spec = REGISTRY.get(tool_name)
    if spec is None:
        raise KeyError(f"Unknown tool '{tool_name}'.")
    if tool_name not in (agent.tools or []):
        raise AutonomyViolation(f"Agent '{agent.name}' is not allowed to use '{tool_name}'.")
    if TIER_ORDER[spec.tier] > TIER_ORDER[agent.max_tier]:
        raise AutonomyViolation(f"Agent '{agent.name}' (max {agent.max_tier}) cannot run {spec.tier} tool '{tool_name}'.")

    ctx_cls = {Tier.T0.value: ReadContext, Tier.T1.value: WriteContext, Tier.T2.value: SuggestContext}[spec.tier]
    from app.auth import _current  # the signed-in person, if any (tests and the seed run without one)

    person = _current.get()
    ctx = ctx_cls(db, agent, spec, person.display_name if person else None)

    previous = dict(db.info)
    db.info.update(write_allowlist=WRITE_ALLOWLIST[spec.tier], tier=spec.tier, tool=tool_name)
    try:
        result = spec.fn(ctx, **kwargs)
        audit.record(
            db,
            actor=agent.name,
            actor_type="agent",
            action=f"tool.{tool_name}",
            tier=spec.tier,
            details={"args": {k: v for k, v in kwargs.items() if isinstance(v, (str, int, float, bool))},
                     "for": ctx.agent_for},
        )
        db.commit()
        return result
    except Exception:
        db.rollback()
        raise
    finally:
        db.info.clear()
        db.info.update(previous)
