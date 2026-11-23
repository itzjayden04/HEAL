import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import tools  # noqa: F401  (registers agent tools)
from app.config import get_settings
from app.db import init_db
from app.auth import current_user, ensure_admin
from app.routers import auth, clinical, health, liaison, registry

logging.basicConfig(level=logging.INFO)



@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    ensure_admin()
    yield


app = FastAPI(title="HEAL API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(health.router)
app.include_router(auth.router, prefix="/api")
signed_in = [Depends(current_user)]
app.include_router(registry.router, prefix="/api", dependencies=signed_in)
app.include_router(clinical.router, prefix="/api", dependencies=signed_in)
app.include_router(liaison.router, prefix="/api", dependencies=signed_in)
