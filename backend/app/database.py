from __future__ import annotations
import logging
from typing import Generator, Dict, Any, Optional
from sqlalchemy import create_engine, text, Engine
from sqlalchemy.orm import declarative_base, sessionmaker, Session
from sqlalchemy.exc import OperationalError, InterfaceError, TimeoutError as SQLAlchemyTimeoutError
from app.config import settings

logger = logging.getLogger("smart_queue.database")

# SQLAlchemy declarative base for models
Base = declarative_base()

_engine: Optional[Engine] = None
_SessionLocal = None


class DatabaseUnavailableError(Exception):
    """Raised when the database is unconfigured, unreachable, or times out."""


def get_engine() -> Optional[Engine]:
    """
    Lazily creates and returns the SQLAlchemy Engine configured for Supabase.
    Applies production-safe connection pooling, concise timeouts, and pre-ping checks.
    """
    global _engine, _SessionLocal
    if _engine is not None:
        return _engine

    db_url = settings.get_database_url()
    if not db_url:
        logger.warning("No DATABASE_URL configured. Database engine will not be initialized.")
        return None

    try:
        # Concise connect & pool timeouts prevent long hangs when Supabase is unreachable
        if db_url.startswith("sqlite"):
            _engine = create_engine(
                db_url,
                connect_args={"check_same_thread": False},
            )
        else:
            _engine = create_engine(
                db_url,
                pool_size=10,
                max_overflow=5,
                pool_timeout=10,
                pool_recycle=1800,
                pool_pre_ping=True,
                connect_args={"connect_timeout": 5},
            )
        _SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=_engine)
        logger.info("SQLAlchemy engine initialized successfully.")
        return _engine
    except Exception as exc:
        logger.error(f"Failed to create SQLAlchemy engine: {exc}")
        return None


def get_session_factory():
    global _SessionLocal
    if _SessionLocal is None:
        get_engine()
    return _SessionLocal


def SessionLocal() -> Session:
    """Convenience helper returning a database session from the initialized factory."""
    factory = get_session_factory()
    if factory is None:
        raise DatabaseUnavailableError("Database connection is not configured.")
    return factory()


def get_db() -> Generator[Session, None, None]:
    """
    FastAPI dependency that provides a database session per request
    and ensures proper teardown. Raises DatabaseUnavailableError when unconfigured.
    """
    session_factory = get_session_factory()
    if session_factory is None:
        raise DatabaseUnavailableError("Database connection is not configured.")

    try:
        db = session_factory()
    except (OperationalError, InterfaceError, SQLAlchemyTimeoutError) as exc:
        logger.error(f"Database session initialization failed: {type(exc).__name__}")
        raise DatabaseUnavailableError("Unable to establish database session.") from exc

    try:
        yield db
    finally:
        db.close()


def check_database_connection() -> Dict[str, Any]:
    """
    Performs a safe, non-destructive connection check against the configured database.
    Executes SELECT 1; with low timeout to prevent hanging health checks.
    Sanitizes all public responses so credentials, env variable names, or vendor internals never leak.
    """
    engine = get_engine()
    if engine is None:
        return {
            "connected": False,
            "message": "Hospital queue data service is not currently connected."
        }

    try:
        with engine.connect() as connection:
            result = connection.execute(text("SELECT 1;"))
            result.scalar()
            return {
                "connected": True,
                "message": "Hospital queue service is operational."
            }
    except Exception as exc:
        logger.warning(f"Database health check failed ({type(exc).__name__}).")
        return {
            "connected": False,
            "message": "Hospital queue data service is temporarily unavailable."
        }
