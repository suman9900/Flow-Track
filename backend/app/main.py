from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import accounting, admin, auth, devices, events
from app.core.config import get_settings
from app.db.session import SessionLocal
from app.services.bootstrap import ensure_bootstrap_data


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db = SessionLocal()
    try:
        ensure_bootstrap_data(db)
    finally:
        db.close()
    yield


def create_app(bootstrap_on_startup: bool = True) -> FastAPI:
    settings = get_settings()

    @asynccontextmanager
    async def managed_lifespan(_app: FastAPI):
        if bootstrap_on_startup:
            db = SessionLocal()
            try:
                ensure_bootstrap_data(db)
            finally:
                db.close()
        yield

    app = FastAPI(
        title=settings.APP_NAME,
        version="0.1.0",
        lifespan=managed_lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health", tags=["health"])
    def health_check() -> dict[str, str]:
        return {"status": "ok", "service": settings.APP_NAME}

    api_v1 = APIRouter(prefix="/api/v1")
    api_v1.include_router(auth.router)
    api_v1.include_router(devices.router)
    api_v1.include_router(events.router)
    api_v1.include_router(admin.router)
    api_v1.include_router(accounting.router)
    app.include_router(api_v1)

    return app


app = create_app()
