import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import tools  # noqa: F401  (registers agent tools)
from app.config import get_settings
from app.db import init_db
from app.routers import clinical, health, liaison, registry

logging.basicConfig(level=logging.INFO)



@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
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
app.include_router(registry.router, prefix="/api")
app.include_router(clinical.router, prefix="/api")
app.include_router(liaison.router, prefix="/api")
