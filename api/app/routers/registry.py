from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.autonomy import AutonomyViolation, run_tool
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
    try:
        return {"result": run_tool(db, agent, tool_name, **body.args)}
    except AutonomyViolation as e:
        raise HTTPException(403, str(e)) from e
    except (KeyError, ValueError, TypeError) as e:
        raise HTTPException(400, str(e)) from e
