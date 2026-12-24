"""Staff messages: inbox, channels, groups. See app/messages.py."""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import messages as M
from app.audit import record
from app.auth import _current, actor
from app.db import get_db
from app.models import AuthSession, Message, MessageGroup, User

router = APIRouter(tags=["messages"])


def _me() -> tuple[User, str]:
    _, role = actor()
    user = _current.get()
    return user, role


class CardIn(BaseModel):
    kind: str = Field(pattern="^(order|task|bed)$")
    id: int


class MessageIn(BaseModel):
    channel: str = Field(pattern="^(general|department|personnel|group)$")
    target: str | None = Field(default=None, max_length=64)
    subject: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=5000)
    priority: str = Field(default="normal", pattern="^(critical|urgent|normal|low)$")
    patient_id: int | None = None
    card: CardIn | None = None


class ReplyIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)


class StateIn(BaseModel):
    read: bool | None = None
    starred: bool | None = None
    archived: bool | None = None


class GroupIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str | None = Field(default=None, max_length=200)
    members: list[str] = Field(default_factory=list, max_length=60)


def _visible_message(db: Session, message_id: int, user: User, role: str) -> Message:
    m = db.get(Message, message_id)
    if m is not None and m.parent_id:
        m = db.get(Message, m.parent_id)
    if m is None or not M.can_see(db, m, user.username, role):
        raise HTTPException(404, "Message not found")
    return m


@router.get("/messages")
def list_messages(box: str = "inbox", q: str = "", sort: str = "priority", priority: str = "", db: Session = Depends(get_db)):
    user, role = _me()
    return M.inbox(db, user.username, role, box=box, q=q[:200], sort=sort, priority=priority)


@router.get("/messages/summary")
def message_summary(db: Session = Depends(get_db)):
    user, role = _me()
    return M.summary(db, user.username, role)


@router.get("/messages/directory")
def directory(db: Session = Depends(get_db)):
    """Who and where you can write to: departments, people and your groups."""
    from app.hospital import ROLE_BY_NAME

    user, role = _me()
    now = datetime.now(timezone.utc)
    here = set(db.scalars(select(AuthSession.user_id).where(AuthSession.expires_at > now,
                                                            AuthSession.created_at > now - timedelta(hours=12))))
    people = [{"online": u.id in here, "username": u.username, "name": u.display_name, "role": u.role,
               "role_label": ROLE_BY_NAME[u.role].label if u.role in ROLE_BY_NAME else u.role,
               "department": M.dept_of(u.role)}
              for u in db.scalars(select(User).where(User.active.is_(True)).order_by(User.display_name)) if u.id != user.id]
    groups = [{"id": g.id, "name": g.name, "description": g.description, "icon": g.icon, "members": g.members,
               "created_by": g.created_by} for g in M.my_groups(db, user.username)]
    return {"departments": M.departments(), "people": people, "groups": groups,
            "can_broadcast": role in M.BROADCASTERS, "my_department": M.dept_of(role)}


@router.get("/messages/chats")
def list_chats(db: Session = Depends(get_db)):
    user, role = _me()
    return M.chats(db, user.username, role)


@router.get("/messages/chats/{key}")
def open_chat(key: str, db: Session = Depends(get_db)):
    user, role = _me()
    out = M.chat(db, user.username, role, key)
    db.commit()
    return out


@router.post("/messages", status_code=201)
def send(body: MessageIn, db: Session = Depends(get_db)):
    user, role = _me()
    if body.channel == "general" and role not in M.BROADCASTERS:
        raise HTTPException(403, "Only the administrator and team leads can post to everyone. Try your department or a group.")
    try:
        m = M.post(db, channel=body.channel, target=body.target, subject=body.subject, body=body.body,
                   priority=body.priority, sender=user, sender_role=role, patient_id=body.patient_id,
                   card=body.card.model_dump() if body.card else None)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    record(db, actor=user.display_name, actor_type="human", role=role, action="message.sent", entity="message", entity_id=m.id,
           details={"channel": m.channel, "to": M.where_label(db, m), "priority": m.priority, "subject": m.subject})
    db.commit()
    return M.thread(db, m, user.username)


@router.get("/messages/{message_id}")
def open_message(message_id: int, db: Session = Depends(get_db)):
    user, role = _me()
    m = _visible_message(db, message_id, user, role)
    M.set_state(db, m.id, user.username, read=True)
    db.commit()
    return M.thread(db, m, user.username)


@router.post("/messages/{message_id}/reply", status_code=201)
def reply(message_id: int, body: ReplyIn, db: Session = Depends(get_db)):
    user, role = _me()
    parent = _visible_message(db, message_id, user, role)
    try:
        M.post(db, channel=parent.channel, target=parent.target, subject=parent.subject, body=body.body,
               sender=user, sender_role=role, parent=parent)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    db.commit()
    return M.thread(db, parent, user.username)


@router.post("/messages/{message_id}/state")
def change_state(message_id: int, body: StateIn, db: Session = Depends(get_db)):
    user, role = _me()
    m = _visible_message(db, message_id, user, role)
    M.set_state(db, m.id, user.username, **body.model_dump())
    db.commit()
    return {"ok": True}


@router.post("/messages/read-all")
def read_all(box: str = "inbox", db: Session = Depends(get_db)):
    user, role = _me()
    rows = M.inbox(db, user.username, role, box=box, limit=1000)
    for r in rows:
        if r["unread"]:
            M.set_state(db, r["id"], user.username, read=True)
    db.commit()
    return {"marked": sum(1 for r in rows if r["unread"])}


@router.post("/message-groups", status_code=201)
def create_group(body: GroupIn, db: Session = Depends(get_db)):
    user, _ = _me()
    known = set(db.scalars(select(User.username).where(User.username.in_(body.members))))
    g = MessageGroup(name=body.name.strip(), description=(body.description or "").strip() or None,
                     members=sorted(known | {user.username}), created_by=user.username)
    db.add(g)
    db.flush()
    record(db, actor=user.display_name, actor_type="human", action="message.group_created", entity="message_group",
           entity_id=g.id, details={"name": g.name, "members": len(g.members)})
    db.commit()
    return {"id": g.id, "name": g.name, "description": g.description, "icon": g.icon, "members": g.members, "created_by": g.created_by}


@router.patch("/message-groups/{group_id}")
def edit_group(group_id: int, body: GroupIn, db: Session = Depends(get_db)):
    user, role = _me()
    g = db.get(MessageGroup, group_id)
    if g is None or (user.username not in g.members and role != "admin"):
        raise HTTPException(404, "Group not found")
    if g.created_by not in (user.username, None) and role != "admin":
        raise HTTPException(403, "Only whoever made the group, or the administrator, can change it")
    known = set(db.scalars(select(User.username).where(User.username.in_(body.members))))
    g.name, g.description = body.name.strip(), (body.description or "").strip() or None
    g.members = sorted(known | {user.username})
    db.commit()
    return {"id": g.id, "name": g.name, "description": g.description, "icon": g.icon, "members": g.members, "created_by": g.created_by}
