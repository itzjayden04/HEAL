from collections.abc import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings

engine = create_engine(get_settings().sqlalchemy_url, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create all tables. Idempotent. Good enough for a hackathon; swap for Alembic if the schema churns."""
    from app import models  # noqa: F401  (registers tables on Base.metadata)

    Base.metadata.create_all(bind=engine)
    # create_all never alters an existing table: add columns that arrived after the first deploy.
    from sqlalchemy import text

    with engine.begin() as c:
        for stmt in (
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS work_types VARCHAR[] DEFAULT '{}'",
            "ALTER TABLE auth_sessions ADD COLUMN IF NOT EXISTS role VARCHAR(32)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS password_enc TEXT",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_name VARCHAR(40)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_avatar VARCHAR(32)",
            "ALTER TABLE liaison_threads ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id)",
            "ALTER TABLE patients ADD COLUMN IF NOT EXISTS pgx JSONB DEFAULT '[]'::jsonb",
            "ALTER TABLE patients ADD COLUMN IF NOT EXISTS profile JSONB DEFAULT '{}'::jsonb",
            "ALTER TABLE messages ADD COLUMN IF NOT EXISTS card JSONB",
            "ALTER TABLE encounters ADD COLUMN IF NOT EXISTS stay JSONB DEFAULT '{}'::jsonb",
        ):
            c.execute(text(stmt))
