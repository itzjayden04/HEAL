from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.autonomy import REGISTRY, AutonomyViolation, run_tool
from app import audit
from app.auth import actor
from app.db import get_db
from app.models import Agent, RoleManifest, Tool
from app.schemas import AgentOut, AgentPatch, ManifestOut, ManifestSummary, RunToolIn, ToolOut

router = APIRouter(tags=["registry"])


@router.get("/manifests", response_model=list[ManifestSummary])
def list_manifests(db: Session = Depends(get_db)):
    return db.scalars(select(RoleManifest).order_by(RoleManifest.id)).all()


@router.get("/manifests/{role}", response_model=ManifestOut)
def get_manifest(role: str, db: Session = Depends(get_db)):
    """A workspace's layout: only the one this session is working in. An administrator who wants another role's
    workspace opens it from the admin workspace (POST /auth/work-type), which moves the session there first."""
    _, mine = actor()
    if role != mine:
        raise HTTPException(403, "That workspace belongs to another role")
    m = db.scalar(select(RoleManifest).where(RoleManifest.role == role))
    if m is None:
        raise HTTPException(404, f"No manifest for role '{role}'")
    return m


@router.get("/agents", response_model=list[AgentOut])
def list_agents(db: Session = Depends(get_db)):
    return db.scalars(select(Agent).order_by(Agent.department, Agent.name)).all()


@router.patch("/agents/{agent_name}", response_model=AgentOut)
def set_agent_enabled(agent_name: str, body: AgentPatch, db: Session = Depends(get_db)):
    """Admin kill switch. A disabled agent cannot run any tool."""
    agent = db.scalar(select(Agent).where(Agent.name == agent_name))
    if agent is None:
        raise HTTPException(404, f"No agent '{agent_name}'")
    who, role = actor()
    if role != "admin":
        raise HTTPException(403, "Only an administrator can switch agents on or off")
    agent.enabled = body.enabled
    audit.record(db, actor=who, actor_type="human", role="admin",
                 action="agent.enabled" if body.enabled else "agent.disabled", entity="agent", entity_id=agent.id)
    db.commit()
    return agent


@router.get("/tools", response_model=list[ToolOut])
def list_tools(db: Session = Depends(get_db)):
    return db.scalars(select(Tool).order_by(Tool.department, Tool.name)).all()


@router.post("/agents/{agent_name}/tools/{tool_name}")
def invoke_tool(agent_name: str, tool_name: str, body: RunToolIn, db: Session = Depends(get_db)):
    agent = db.scalar(select(Agent).where(Agent.name == agent_name, Agent.enabled.is_(True)))
    if agent is None:
        raise HTTPException(404, f"No enabled agent '{agent_name}'")
    _, role = actor()
    if agent_name not in _team(db, role):
        raise HTTPException(403, f"The {agent.display_name} doesn't work for your work type")
    try:
        return {"result": run_tool(db, agent, tool_name, **body.args)}
    except AutonomyViolation as e:
        raise HTTPException(403, str(e)) from e
    except (KeyError, ValueError, TypeError) as e:
        raise HTTPException(400, str(e)) from e


# ---------------------------------------------------------------- your agent
def _team(db: Session, role: str) -> list[str]:
    """The agents that work for this work type: its manifest's agents, plus Liaison for everyone."""
    m = db.scalar(select(RoleManifest).where(RoleManifest.role == role))
    names = list((m.manifest or {}).get("agents", [])) if m else []
    if role == "admin":
        names = list(db.scalars(select(Agent.name)))
    return list(dict.fromkeys([*names, "liaison"]))


def _params(tool_name: str) -> list[dict]:
    import inspect

    spec = REGISTRY.get(tool_name)
    if spec is None:
        return []
    out = []
    for name, p in list(inspect.signature(spec.fn).parameters.items())[1:]:
        ann = p.annotation if isinstance(p.annotation, str) else getattr(p.annotation, "__name__", str(p.annotation))
        out.append({"name": name, "type": str(ann).replace("typing.", "").replace(" | None", "").replace("Optional[", ""),
                    "required": p.default is inspect.Parameter.empty,
                    "default": None if p.default is inspect.Parameter.empty else p.default})
    return out


@router.get("/me/agent")
def my_agent(db: Session = Depends(get_db)):
    """Your own agent for the work type you signed in with: the agents on your team, every tool they hold,
    what each tool may do on its own, who signs its output, and what it has done for you."""
    from app.auth import _current
    from app.models import AuditLog

    who, role = actor()
    user = _current.get()
    m = db.scalar(select(RoleManifest).where(RoleManifest.role == role))
    agents = {a.name: a for a in db.scalars(select(Agent).where(Agent.name.in_(_team(db, role))))}
    tools = {t.name: t for t in db.scalars(select(Tool))}
    mine = db.scalars(select(AuditLog).where(AuditLog.actor_type == "agent", AuditLog.details["for"].astext == who)
                      .order_by(AuditLog.ts.desc()).limit(200)).all()
    used: dict[str, list] = {}
    for e in mine:
        used.setdefault(e.action.removeprefix("tool."), []).append(e)
    team = []
    for name in _team(db, role):
        a = agents.get(name)
        if a is None:
            continue
        team.append({
            "name": a.name, "display_name": a.display_name, "department": a.department, "description": a.description,
            "max_tier": a.max_tier, "enabled": a.enabled,
            "tools": [{
                "name": tn, "display_name": tools[tn].display_name if tn in tools else tn,
                "description": tools[tn].description if tn in tools else "", "tier": REGISTRY[tn].tier if tn in REGISTRY else (tools[tn].tier if tn in tools else "T0"),
                "approver_role": REGISTRY[tn].approver_role if tn in REGISTRY else None,
                "built": tn in REGISTRY, "params": _params(tn), "doc": (REGISTRY[tn].fn.__doc__ or "").strip() if tn in REGISTRY else "",
                "uses": len(used.get(tn, [])), "last_used": used[tn][0].ts if used.get(tn) else None,
            } for tn in a.tools],
        })
    first = (user.display_name if user else who).replace("Dr. ", "").split()[0]
    return {
        "name": f"{first}'s {(m.display_name if m else role).replace('ED ', 'ED ')} agent",
        "for": who, "work_type": role, "work_type_label": m.display_name if m else role,
        "summary": (m.manifest or {}).get("summary") if m else None,
        "team": team,
        "recent": [{"id": e.id, "tool": e.action.removeprefix("tool."), "agent": e.actor, "tier": e.tier, "ts": e.ts,
                    "args": (e.details or {}).get("args", {})} for e in mine[:15]],
    }
