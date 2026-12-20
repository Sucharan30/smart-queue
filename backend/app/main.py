from __future__ import annotations
import asyncio
from contextlib import asynccontextmanager
import os
import logging
from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError, InterfaceError, TimeoutError as SQLAlchemyTimeoutError
import psycopg

from app.config import settings
from app.database import DatabaseUnavailableError, SessionLocal
from app.routes import api_router
from app.services.notification_service import (
    NotificationService,
    clear_outbox_wakeup,
    register_outbox_wakeup,
)

# Configure logging
logging.basicConfig(
    level=logging.INFO if settings.DEBUG else logging.WARNING,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("smart_queue")


def _run_outbox_tick() -> None:
    db = SessionLocal()
    try:
        NotificationService.process_outbox_batch(db=db, limit=25)
    finally:
        db.close()


async def _outbox_worker_loop(
    app_instance: FastAPI,
    stop_event: asyncio.Event,
    wakeup_event: asyncio.Event,
) -> None:
    while not stop_event.is_set():
        poll_seconds = max(1.0, float(settings.NOTIFICATION_OUTBOX_POLL_SECONDS))
        try:
            await asyncio.wait_for(wakeup_event.wait(), timeout=poll_seconds)
        except asyncio.TimeoutError:
            pass
        wakeup_event.clear()

        if stop_event.is_set():
            break
        if (
            not settings.NOTIFICATION_WORKER_ENABLED
            or app_instance.dependency_overrides
            or not settings.get_database_url()
        ):
            continue

        try:
            await asyncio.to_thread(_run_outbox_tick)
        except DatabaseUnavailableError:
            logger.debug("Outbox worker skipped tick: database unavailable.")
        except Exception as exc:
            logger.warning("Outbox worker tick failed safely: %s", type(exc).__name__)


@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    stop_event = asyncio.Event()
    wakeup_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    register_outbox_wakeup(wakeup_event, loop)
    worker_task = asyncio.create_task(_outbox_worker_loop(app_instance, stop_event, wakeup_event))
    try:
        yield
    finally:
        stop_event.set()
        wakeup_event.set()
        worker_task.cancel()
        try:
            await worker_task
        except asyncio.CancelledError:
            pass
        clear_outbox_wakeup()


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.API_VERSION,
    description="Backend API for Smart Queuing System in Public Hospitals (Cloud Architecture: Render + Supabase)",
    docs_url="/docs",
    redoc_url="/redoc",
    lifespan=lifespan,
)


# ---------------------------------------------------------------------------
# Exception Handlers: Safe DB Unavailability (503) & Readable Validation (422)
# ---------------------------------------------------------------------------

def _database_unavailable_response(exc: Exception) -> JSONResponse:
    """Returns sanitized HTTP 503 response without leaking credentials or SQL details."""
    logger.error(f"Database unavailable error handled safely: {type(exc).__name__}: {exc}")
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "error_code": "DATABASE_UNAVAILABLE",
            "detail": "The hospital database service is temporarily unavailable. Please try again shortly.",
        },
    )


@app.exception_handler(DatabaseUnavailableError)
async def handle_db_unavailable_custom(request: Request, exc: DatabaseUnavailableError):
    return _database_unavailable_response(exc)


@app.exception_handler(OperationalError)
async def handle_sqlalchemy_operational_error(request: Request, exc: OperationalError):
    return _database_unavailable_response(exc)


@app.exception_handler(InterfaceError)
async def handle_sqlalchemy_interface_error(request: Request, exc: InterfaceError):
    return _database_unavailable_response(exc)


@app.exception_handler(SQLAlchemyTimeoutError)
async def handle_sqlalchemy_timeout_error(request: Request, exc: SQLAlchemyTimeoutError):
    return _database_unavailable_response(exc)


@app.exception_handler(psycopg.OperationalError)
async def handle_psycopg_operational_error(request: Request, exc: psycopg.OperationalError):
    return _database_unavailable_response(exc)


@app.exception_handler(psycopg.InterfaceError)
async def handle_psycopg_interface_error(request: Request, exc: psycopg.InterfaceError):
    return _database_unavailable_response(exc)


def _clean_pydantic_message(raw_msg: str, field_name: str) -> str:
    """Strips internal Pydantic prefixes and translates generic schema messages."""
    msg = (raw_msg or "").strip()
    if msg.startswith("Value error, "):
        msg = msg[len("Value error, "):].strip()
    if msg == "Field required":
        label = field_name.replace("_", " ").capitalize()
        return f"{label} is required."
    if msg.startswith("String should have at least "):
        return f"Please enter a longer value for {field_name.replace('_', ' ')}."
    if msg.startswith("Input should be a valid UUID"):
        return f"Please select a valid {field_name.replace('_id', '').replace('_', ' ')}."
    return msg


@app.exception_handler(RequestValidationError)
async def handle_validation_error(request: Request, exc: RequestValidationError):
    """
    Preserves detailed validation context in server logs while stripping technical
    Pydantic prefixes so users receive clear, understandable feedback.
    Keeps the FastAPI 'detail' list shape intact for schema/API compatibility.
    """
    logger.warning(f"Validation error on {request.method} {request.url.path}: {exc.errors()}")
    cleaned_errors = []
    for err in exc.errors():
        loc = err.get("loc", [])
        field_name = str(loc[-1]) if loc else "input"
        cleaned_item = {
            "type": err.get("type", "validation_error"),
            "loc": list(loc),
            "msg": _clean_pydantic_message(str(err.get("msg", "")), field_name),
        }
        cleaned_errors.append(cleaned_item)

    return JSONResponse(
        status_code=422,
        content={"detail": cleaned_errors},
    )


@app.exception_handler(Exception)
async def handle_unexpected_exception(request: Request, exc: Exception):
    """
    N12: Catch-all exception handler keeping tracebacks and SQL errors inside secure server logs
    while returning calm, generic error feedback to API callers.
    """
    if isinstance(exc, HTTPException):
        raise exc
    logger.exception(
        "Unhandled server exception on %s %s (%s)",
        request.method,
        request.url.path,
        type(exc).__name__,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "error_code": "INTERNAL_SERVER_ERROR",
            "detail": "An unexpected hospital service error occurred. Please try again or contact reception.",
        },
    )


# Configure CORS with explicitly defined origins
origins = settings.get_cors_origins()
logger.info(f"CORS origins configured: {origins}")

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register API routes
app.include_router(api_router)


@app.get("/", tags=["Root"])
def root():
    """
    Root endpoint confirming service availability without exposing internal environment config.
    """
    return {
        "project": settings.PROJECT_NAME,
        "status": "operational",
        "liveness_endpoint": "/api/health",
        "readiness_endpoint": "/api/ready",
    }


if __name__ == "__main__":
    import uvicorn
    # Render provides PORT in the environment
    port = int(os.environ.get("PORT", settings.PORT))
    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=port,
        reload=settings.DEBUG and not settings.is_production
    )
