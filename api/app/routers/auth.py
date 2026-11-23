from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import audit
from app.auth import check_password, current_user, end_session, hash_password, require_admin, start_session
from app.db import get_db
from app.models import RoleManifest, User

router = APIRouter(tags=["auth"])


class LoginIn(BaseModel):
    username: str
    password: str


class UserIn(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    display_name: str = Field(min_length=2, max_length=120)
    title: str | None = None
    role: str
    password: str = Field(min_length=6, max_length=128)


class UserPatch(BaseModel):
    display_name: str | None = None
    title: str | None = None
    role: str | None = None
    active: bool | None = None
    password: str | None = Field(default=None, min_length=5, max_length=128)


class PasswordIn(BaseModel):
    current: str
    new: str = Field(min_length=6, max_length=128)


def out(u: User) -> dict:
    return {"id": u.id, "username": u.username, "display_name": u.display_name, "title": u.title, "role": u.role,
            "active": u.active, "last_login_at": u.last_login_at}


@router.post("/auth/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    u = db.scalar(select(User).where(func.lower(User.username) == body.username.strip().lower()))
    if u is None or not u.active or not check_password(body.password, u.password_hash):
        raise HTTPException(401, "Wrong username or password")
    token = start_session(db, u)
    audit.record(db, actor=u.display_name, actor_type="human", role=u.role, action="user.signed_in", entity="user", entity_id=u.id)
    db.commit()
    return {"token": token, "user": out(u)}


@router.post("/auth/logout", status_code=204)
def logout(authorization: str | None = Header(None), db: Session = Depends(get_db)):
    if authorization and authorization.lower().startswith("bearer "):
        end_session(db, authorization[7:].strip())


@router.get("/auth/me")
def me(user: User = Depends(current_user)):
    return out(user)


@router.post("/auth/password", status_code=204)
def change_password(body: PasswordIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    u = db.get(User, user.id)
    if not check_password(body.current, u.password_hash):
        raise HTTPException(400, "Current password is wrong")
    u.password_hash = hash_password(body.new)
    db.commit()


def _check_role(db: Session, role: str) -> None:
    if role != "admin" and db.scalar(select(RoleManifest.id).where(RoleManifest.role == role)) is None:
        raise HTTPException(400, f"Unknown role '{role}'")


@router.get("/users")
def list_users(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [out(u) for u in db.scalars(select(User).order_by(User.role, User.display_name))]


@router.post("/users", status_code=201)
def create_user(body: UserIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    _check_role(db, body.role)
    if db.scalar(select(User.id).where(func.lower(User.username) == body.username.lower())):
        raise HTTPException(409, "That username is taken")
    u = User(username=body.username, display_name=body.display_name.strip(), title=body.title, role=body.role,
             password_hash=hash_password(body.password))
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
    if body.role:
        _check_role(db, body.role)
    if u.id == admin.id and (body.active is False or (body.role and body.role != "admin")):
        raise HTTPException(400, "You can't lock yourself out")
    for k in ("display_name", "title", "role", "active"):
        v = getattr(body, k)
        if v is not None:
            setattr(u, k, v)
    if body.password:
        u.password_hash = hash_password(body.password)
    audit.record(db, actor=admin.display_name, actor_type="human", role="admin", action="user.updated", entity="user",
                 entity_id=u.id, details=body.model_dump(exclude={"password"}, exclude_none=True))
    db.commit()
    return out(u)
