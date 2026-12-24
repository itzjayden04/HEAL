import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import tools  # noqa: F401  (registers agent tools)
from app.config import get_settings
from app import hospital
from app.db import SessionLocal, init_db
from app.auth import at_work, ensure_accounts
from app.routers import auth, clinical, health, imaging, knowledge, liaison, messages, planning, registry

logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    with SessionLocal() as db:  # bring work types, agents and tools in line with app/hospital.py
        logging.getLogger("heal").info("Hospital catalogue synced: %s new", hospital.sync(db))
    from app import stay

    with SessionLocal() as db:
        logging.getLogger("heal").info("Visits: %s in a ward bed marked admitted", stay.admit_placed(db))
    logging.getLogger("heal").info("Accounts: %s created (one per work type)", ensure_accounts())
    from app import messages as staff_messages

    with SessionLocal() as db:
        logging.getLogger("heal").info("Messages: %s first messages posted", staff_messages.ensure_defaults(db))
    from app import pgx_demo

    with SessionLocal() as db:
        logging.getLogger("heal").info("Precision Prescribing samples: %s added", pgx_demo.ensure(db))
    from app import appointments, rota

    with SessionLocal() as db:
        logging.getLogger("heal").info("Samples: %s shifts, %s appointments", rota.ensure_demo(db), appointments.ensure_demo(db))
    from app import imaging_ai

    imaging_ai.warm_up()  # loads the image models in the background
    from app import knowledge as kb

    logging.getLogger("heal").info("Knowledge base: %s", kb.stats())  # builds the shared search index once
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
signed_in = [Depends(at_work)]
app.include_router(registry.router, prefix="/api", dependencies=signed_in)
app.include_router(clinical.router, prefix="/api", dependencies=signed_in)
app.include_router(liaison.router, prefix="/api", dependencies=signed_in)
app.include_router(imaging.router, prefix="/api", dependencies=signed_in)
app.include_router(messages.router, prefix="/api", dependencies=signed_in)
app.include_router(knowledge.router, prefix="/api", dependencies=signed_in)
app.include_router(planning.router, prefix="/api", dependencies=signed_in)
