from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import audit
from datetime import datetime, timedelta, timezone

from app.auth import (check_password, current_role, current_user, end_session, require_admin, session_of, set_password,
                      start_session, unseal_password, work_types_of)
from app.db import get_db
from app.models import Approval, AuditLog, AuthSession, ClinicalNote, RoleManifest, User

router = APIRouter(tags=["auth"])


class LoginIn(BaseModel):
    username: str
    password: str
    work_type: str | None = None


class WorkTypeIn(BaseModel):
    work_type: str


class UserIn(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    display_name: str = Field(min_length=2, max_length=120)
    title: str | None = None
    role: str
    work_types: list[str] = []
    password: str = Field(min_length=4, max_length=128)


class UserPatch(BaseModel):
    display_name: str | None = None
    title: str | None = None
    role: str | None = None
    work_types: list[str] | None = None
    active: bool | None = None
    password: str | None = Field(default=None, min_length=4, max_length=128)


def out(u: User, db: Session | None = None) -> dict:
    d = {"id": u.id, "username": u.username, "display_name": u.display_name, "title": u.title, "role": u.role,
         "work_types": list(dict.fromkeys([u.role, *(u.work_types or [])])), "active": u.active, "last_login_at": u.last_login_at,
         "agent_name": u.agent_name, "agent_avatar": u.agent_avatar}
    if db is not None:
        d["allowed_work_types"] = work_types_of(db, u)
    return d


def _work_type_label(db: Session, role: str) -> dict:
    m = db.scalar(select(RoleManifest).where(RoleManifest.role == role))
    return {"role": role, "display_name": m.display_name if m else role.replace("_", " ").title(),
            "department": m.department if m else "admin", "summary": (m.manifest or {}).get("summary") if m else None,
            "group": (m.manifest or {}).get("group") if m else "Administration",
            "icon": (m.manifest or {}).get("icon") if m else "person", "color": m.color if m else "slate"}


@router.post("/auth/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    """Sign in to one role. The role is picked first; the account must hold it. The administrator account signs in
    only as Administrator; it opens other roles' workspaces from inside the admin workspace (POST /auth/work-type)."""
    u = db.scalar(select(User).where(func.lower(User.username) == body.username.strip().lower()))
    if u is None or not u.active or not check_password(body.password, u.password_hash):
        raise HTTPException(401, "Wrong username or password")
    allowed = work_types_of(db, u)
    if u.role == "admin" and body.work_type and body.work_type != "admin":
        raise HTTPException(403, "The administrator account signs in as Administrator. Open other roles from the admin workspace.")
    if u.role == "admin":
        allowed = ["admin"]
    if body.work_type and body.work_type not in allowed:
        label = _work_type_label(db, body.work_type)["display_name"]
        raise HTTPException(403, f"This account can't sign in as {label}. Pick the role on your account.")
    role = body.work_type or (allowed[0] if len(allowed) == 1 else None)
    token = start_session(db, u, role)
    audit.record(db, actor=u.display_name, actor_type="human", role=role, action="user.signed_in", entity="user",
                 entity_id=u.id, details={"work_type": role})
    db.commit()
    return {"token": token, "user": out(u, db), "work_type": role,
            "work_types": [_work_type_label(db, r) for r in allowed]}


@router.get("/auth/roles")
def sign_in_roles(db: Session = Depends(get_db)):
    """Every role on the sign-in picker. Public: names only, no accounts."""
    return [_work_type_label(db, r) for r in ["admin", *[r for r in db.scalars(select(RoleManifest.role).order_by(RoleManifest.id)) if r != "admin"]]]


@router.post("/auth/work-type")
def choose_work_type(body: WorkTypeIn, authorization: str | None = Header(None), user: User = Depends(current_user),
                     db: Session = Depends(get_db)):
    """Pick (or switch) the work type for this session. Your agent and workspace follow it."""
    if body.work_type not in work_types_of(db, user):
        raise HTTPException(403, "You don't have that work type")
    s = session_of(db, authorization)
    if user.role == "admin" and body.work_type != "admin" and s.role != "admin":
        raise HTTPException(409, "Go back to the admin workspace first, then open another role from there")
    s.role = body.work_type
    audit.record(db, actor=user.display_name, actor_type="human", role=body.work_type, action="user.work_type",
                 entity="user", entity_id=user.id, details={"work_type": body.work_type})
    db.commit()
    return {"work_type": s.role}


@router.post("/auth/logout", status_code=204)
def logout(authorization: str | None = Header(None), db: Session = Depends(get_db)):
    if authorization and authorization.lower().startswith("bearer "):
        end_session(db, authorization[7:].strip())


@router.get("/auth/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return {**out(user, db), "work_type": current_role(),
            "work_types": [_work_type_label(db, r) for r in work_types_of(db, user)]}


# The avatars the web app can draw (web/components/buddy.tsx). Anything else falls back to the default.
AGENT_AVATARS = {"sprout", "robot", "cat", "bear", "bunny", "fox", "panda", "owl", "penguin", "frog", "chick"}


class AgentLookIn(BaseModel):
    agent_name: str | None = Field(default=None, max_length=40)
    agent_avatar: str | None = None


@router.put("/auth/me/agent")
def set_agent_look(body: AgentLookIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Each person names their own agent and picks its character. Blank resets to the default."""
    name = (body.agent_name or "").strip() or None
    avatar = body.agent_avatar or None
    if avatar is not None and avatar not in AGENT_AVATARS:
        raise HTTPException(422, "Pick one of the characters shown")
    u = db.get(User, user.id)
    u.agent_name, u.agent_avatar = name, avatar
    audit.record(db, actor=u.display_name, actor_type="human", role=current_role(), action="agent.personalised",
                 entity="user", entity_id=u.id, details={"agent_name": name, "agent_avatar": avatar})
    db.commit()
    return {"agent_name": u.agent_name, "agent_avatar": u.agent_avatar}


@router.post("/auth/password", status_code=403)
def change_password():
    """Staff can't change their own password. An administrator sets it from Staff accounts."""
    raise HTTPException(403, "Ask an administrator to change your password")


def _check_role(db: Session, role: str) -> None:
    if role != "admin" and db.scalar(select(RoleManifest.id).where(RoleManifest.role == role)) is None:
        raise HTTPException(400, f"Unknown role '{role}'")


@router.get("/users")
def list_users(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [out(u) for u in db.scalars(select(User).order_by(User.role, User.display_name))]


@router.get("/work-types")
def list_work_types(_: User = Depends(current_user), db: Session = Depends(get_db)):
    return [_work_type_label(db, r) for r in db.scalars(select(RoleManifest.role).order_by(RoleManifest.id))]


@router.post("/users", status_code=201)
def create_user(body: UserIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    for r in [body.role, *body.work_types]:
        _check_role(db, r)
    if db.scalar(select(User.id).where(func.lower(User.username) == body.username.lower())):
        raise HTTPException(409, "That username is taken")
    u = User(username=body.username, display_name=body.display_name.strip(), title=body.title, role=body.role,
             work_types=list(dict.fromkeys([body.role, *body.work_types])))
    set_password(u, body.password)
    db.add(u)
    db.flush()
    audit.record(db, actor=admin.display_name, actor_type="human", role="admin", action="user.created", entity="user",
                 entity_id=u.id, details={"username": u.username, "role": u.role})
    db.commit()
    return out(u)


@router.patch("/users/{user_id}")
def update_user(user_id: int, body: UserPatch, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if u is None:
        raise HTTPException(404, "No such user")
    for r in [*([body.role] if body.role else []), *(body.work_types or [])]:
        _check_role(db, r)
    if u.id == admin.id and (body.active is False or (body.role and body.role != "admin")):
        raise HTTPException(400, "You can't lock yourself out")
    for k in ("display_name", "title", "role", "active"):
        v = getattr(body, k)
        if v is not None:
            setattr(u, k, v)
    if body.work_types is not None or body.role:
        u.work_types = list(dict.fromkeys([u.role, *(body.work_types if body.work_types is not None else u.work_types or [])]))
    if body.password:
        set_password(u, body.password)
        db.query(AuthSession).filter(AuthSession.user_id == u.id).delete()  # a new password signs them out everywhere
    details = body.model_dump(exclude={"password"}, exclude_none=True)
    if body.password:
        details["password_changed"] = True
    audit.record(db, actor=admin.display_name, actor_type="human", role="admin",
                 action="user.password_set" if body.password and len(details) == 1 else "user.updated", entity="user",
                 entity_id=u.id, details=details)
    db.commit()
    return out(u)


@router.get("/users/{user_id}/password")
def read_password(user_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """An administrator reads a staff member's current password. Every read is audited."""
    u = db.get(User, user_id)
    if u is None:
        raise HTTPException(404, "No such user")
    pw = unseal_password(u.password_enc)
    audit.record(db, actor=admin.display_name, actor_type="human", role="admin", action="user.password_viewed",
                 entity="user", entity_id=u.id, details={"username": u.username})
    db.commit()
    return {"username": u.username, "password": pw,
            "note": None if pw else "Not on record. Set a new password to make it readable."}


@router.get("/staff/stats")
def staff_stats(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Activity for every account: who is signed in now, sign-ins and actions this week, sign-offs and signatures."""
    now = datetime.now(timezone.utc)
    week = now - timedelta(days=7)
    day = now - timedelta(hours=24)
    users = db.scalars(select(User).order_by(User.role, User.display_name)).all()
    online = {s.user_id: s.role for s in db.scalars(select(AuthSession).where(AuthSession.expires_at > now,
                                                                                AuthSession.created_at > now - timedelta(hours=12)))}
    events = db.scalars(select(AuditLog).where(AuditLog.actor_type == "human", AuditLog.ts > week)).all()
    by: dict[str, dict] = {}
    for e in events:
        d = by.setdefault(e.actor, {"actions_7d": 0, "actions_24h": 0, "sign_ins_7d": 0, "approvals_7d": 0, "tasks_done_7d": 0,
                                    "last_action_at": None})
        d["actions_7d"] += 1
        d["actions_24h"] += e.ts > day
        d["sign_ins_7d"] += e.action == "user.signed_in"
        d["approvals_7d"] += e.action in ("approval.approved", "approval.rejected", "order.verified", "report.signed")
        d["tasks_done_7d"] += e.action == "task.done"
        d["last_action_at"] = max(d["last_action_at"] or e.ts, e.ts)
    signed = dict(db.execute(select(ClinicalNote.signed_by, func.count()).where(ClinicalNote.status == "signed")
                             .group_by(ClinicalNote.signed_by)).all())
    pending = dict(db.execute(select(Approval.required_role, func.count()).where(Approval.status == "pending")
                              .group_by(Approval.required_role)).all())
    rows = []
    for u in users:
        d = by.get(u.display_name, {})
        rows.append({"id": u.id, "username": u.username, "display_name": u.display_name, "role": u.role, "active": u.active,
                     "online": u.id in online, "online_as": online.get(u.id), "last_login_at": u.last_login_at,
                     "actions_7d": d.get("actions_7d", 0), "actions_24h": d.get("actions_24h", 0),
                     "sign_ins_7d": d.get("sign_ins_7d", 0), "approvals_7d": d.get("approvals_7d", 0),
                     "tasks_done_7d": d.get("tasks_done_7d", 0), "notes_signed": signed.get(u.display_name, 0),
                     "last_action_at": d.get("last_action_at"), "waiting_for_role": pending.get(u.role, 0)})
    return {
        "totals": {"accounts": len(users), "active": sum(u.active for u in users), "online": len(online),
                   "never_signed_in": sum(1 for u in users if u.last_login_at is None),
                   "disabled": sum(not u.active for u in users), "actions_24h": sum(r["actions_24h"] for r in rows),
                   "password_views_7d": sum(1 for e in events if e.action == "user.password_viewed")},
        "users": rows,
    }
