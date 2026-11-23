"""Staff sign-in. Username and password, opaque session tokens, roles from the user record.

The first start creates one administrator (username admin, password admin) when there are no users.
Change that password from the Staff page after the first sign-in.
"""

import hashlib
import hmac
import secrets
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone

from fastapi import Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import SessionLocal, get_db
from app.models import AuthSession, User

SESSION_HOURS = 12
ITERATIONS = 240_000
_current: ContextVar[User | None] = ContextVar("heal_user", default=None)
_view_as: ContextVar[str | None] = ContextVar("heal_view_as", default=None)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, ITERATIONS)
    return f"pbkdf2_sha256${ITERATIONS}${salt.hex()}${dk.hex()}"


def check_password(password: str, stored: str) -> bool:
    try:
        _, iters, salt, digest = stored.split("$")
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), int(iters))
        return hmac.compare_digest(dk.hex(), digest)
    except ValueError:
        return False


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(db: Session, user: User) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    db.add(AuthSession(token_hash=_token_hash(token), user_id=user.id, expires_at=now + timedelta(hours=SESSION_HOURS)))
    user.last_login_at = now
    db.commit()
    return token


def end_session(db: Session, token: str) -> None:
    s = db.get(AuthSession, _token_hash(token))
    if s:
        db.delete(s)
        db.commit()


def ensure_admin() -> None:
    with SessionLocal() as db:
        if db.scalar(select(User.id).limit(1)) is None:
            db.add(User(username="admin", display_name="Administrator", title="System administrator", role="admin",
                        password_hash=hash_password("admin")))
            db.commit()


def _bearer(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


async def current_user(authorization: str | None = Header(None), x_heal_view_as: str | None = Header(None),
                 db: Session = Depends(get_db)) -> User:
    token = _bearer(authorization)
    if not token:
        raise HTTPException(401, "Sign in first")
    s = db.get(AuthSession, _token_hash(token))
    if s is None or s.expires_at < datetime.now(timezone.utc):
        raise HTTPException(401, "Your session has ended. Sign in again.")
    user = db.get(User, s.user_id)
    if user is None or not user.active:
        raise HTTPException(401, "This account is disabled")
    # Async on purpose: a ContextVar set here is seen by the (threadpool) endpoint that runs after it.
    _current.set(user)
    _view_as.set(x_heal_view_as if user.role == "admin" else None)
    return user


async def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "Administrators only")
    return user


def actor(claimed_role: str | None = None) -> tuple[str, str]:
    """Who is acting, from the session, never from the request body. Administrators may act in the
    workspace they are viewing; everyone else acts only as their own role."""
    user = _current.get()
    if user is None:
        raise HTTPException(401, "Sign in first")
    if user.role == "admin":
        return user.display_name, claimed_role or _view_as.get() or "admin"
    if claimed_role and claimed_role != user.role:
        raise HTTPException(403, f"You are signed in as {user.role.replace('_', ' ')}")
    return user.display_name, user.role
