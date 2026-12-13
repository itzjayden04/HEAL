"""Staff sign-in. Pick a role, then username and password. Opaque session tokens, roles from the user record.

Every start makes sure one account exists for each work type, with the work type's key as both username and
password (admin/admin, midwife/midwife, icu_nurse/icu_nurse). Only an administrator sets or changes passwords.

Passwords are checked against a PBKDF2 hash. Because the hospital asked for administrators to be able to read a
staff member's current password, a second copy is kept encrypted (Fernet, key from SECRET_KEY) and only decrypted
for an administrator, and every read is written to the audit log.
"""

import base64
import hashlib
import hmac
import secrets
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone

from fastapi import Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings
from app.db import SessionLocal, get_db
from app.models import AuthSession, RoleManifest, User

SESSION_HOURS = 12
ITERATIONS = 240_000
_current: ContextVar[User | None] = ContextVar("heal_user", default=None)
_role: ContextVar[str | None] = ContextVar("heal_role", default=None)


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


def _fernet() -> Fernet:
    secret = get_settings().secret_key or ("heal:" + get_settings().database_url)
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(secret.encode()).digest()))


def seal_password(password: str) -> str:
    return _fernet().encrypt(password.encode()).decode()


def unseal_password(sealed: str | None) -> str | None:
    if not sealed:
        return None
    try:
        return _fernet().decrypt(sealed.encode()).decode()
    except (InvalidToken, ValueError):
        return None


def set_password(user: User, password: str) -> None:
    user.password_hash = hash_password(password)
    user.password_enc = seal_password(password)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def work_types_of(db: Session, user: User) -> list[str]:
    """Where this person may work. Administrators may open every workspace, but only from the admin workspace."""
    if user.role == "admin":
        return ["admin", *[r for r in db.scalars(select(RoleManifest.role).order_by(RoleManifest.id)) if r != "admin"]]
    types = list(dict.fromkeys([user.role, *(user.work_types or [])]))
    return types


def start_session(db: Session, user: User, role: str | None = None) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    db.add(AuthSession(token_hash=_token_hash(token), user_id=user.id, role=role, expires_at=now + timedelta(hours=SESSION_HOURS)))
    user.last_login_at = now
    db.commit()
    return token


def end_session(db: Session, token: str) -> None:
    s = db.get(AuthSession, _token_hash(token))
    if s:
        db.delete(s)
        db.commit()


def ensure_accounts() -> int:
    """One account for every work type: username and password are the work type's key (admin/admin).
    Existing accounts are never overwritten. Returns how many were created."""
    from app.hospital import ROLES

    made = 0
    with SessionLocal() as db:
        have = {u.username.lower(): u for u in db.scalars(select(User))}
        for r in ROLES:
            u = have.get(r.role)
            if u is None:
                u = User(username=r.role, display_name="Administrator" if r.role == "admin" else r.label,
                         title="System administrator" if r.role == "admin" else r.label, role=r.role, work_types=[r.role])
                set_password(u, r.role)
                db.add(u)
                made += 1
            elif not u.password_enc and check_password(r.role, u.password_hash):
                u.password_enc = seal_password(r.role)  # an older account still on its first password
        db.commit()
    return made


ensure_admin = ensure_accounts  # older name, kept for tests and scripts


def _bearer(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


def session_of(db: Session, authorization: str | None) -> AuthSession | None:
    token = _bearer(authorization)
    return db.get(AuthSession, _token_hash(token)) if token else None


async def current_user(authorization: str | None = Header(None), db: Session = Depends(get_db)) -> User:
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
    _role.set(s.role)
    return user


async def at_work(user: User = Depends(current_user)) -> User:
    """Signed in AND a work type chosen. Everything clinical sits behind this."""
    if not _role.get():
        raise HTTPException(409, "Choose a work type first")
    return user


def current_role() -> str | None:
    return _role.get()


async def require_admin(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "Administrators only")
    return user


def me() -> User:
    """The signed-in person (for things that are theirs alone, such as a starred task)."""
    user = _current.get()
    if user is None:
        raise HTTPException(401, "Sign in first")
    return user


def actor(claimed_role: str | None = None) -> tuple[str, str]:
    """Who is acting, from the session, never from the request body: the person, and the work type they
    chose at sign-in. A body that claims another role is refused."""
    user = _current.get()
    if user is None:
        raise HTTPException(401, "Sign in first")
    role = _role.get() or user.role
    if claimed_role and claimed_role != role:
        raise HTTPException(403, f"You are working as {role.replace('_', ' ')}")
    return user.display_name, role
