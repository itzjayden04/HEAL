from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.autonomy import AutonomyViolation, run_tool
from app.db import get_db
from app.models import Agent, RoleManifest, Tool
from app.schemas import AgentOut, ManifestOut, ManifestSummary, RunToolIn, ToolOut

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
