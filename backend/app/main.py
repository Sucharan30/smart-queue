from __future__ import annotations
import os
import logging
from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError, InterfaceError, TimeoutError as SQLAlchemyTimeoutError
import psycopg

from app.config import settings
from app.database import DatabaseUnavailableError
from app.routes import api_router

# Configure logging
logging.basicConfig(
    level=logging.INFO if settings.DEBUG else logging.WARNING,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("smart_queue")

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.API_VERSION,
    description="Backend API for Smart Queuing System in Public Hospitals (Cloud Architecture: Render + Supabase)",
    docs_url="/docs",
    redoc_url="/redoc"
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
    Root endpoint confirming service availability and guiding developers to API docs and probes.
    """
    return {
        "project": settings.PROJECT_NAME,
        "environment": settings.current_env,
        "status": "operational",
        "docs": "/docs",
        "liveness_endpoint": "/api/health",
        "readiness_endpoint": "/api/ready"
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
