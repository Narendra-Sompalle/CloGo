from threading import Lock

from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app import database
from app.config import settings
from app.database.base import Base
from app.database.urls import database_url

_engine: Engine | None = None
_engine_lock = Lock()


def get_engine() -> Engine:
    """Initialize the configured driver when a database session is first needed."""
    global _engine
    with _engine_lock:
        if _engine is None:
            if database.connection_factory is not None:
                _engine = create_engine(
                    "postgresql+pg8000://",
                    creator=database.connection_factory,
                    poolclass=NullPool,
                )
                return _engine
            url = database_url(settings.database_url)
            if url.drivername == "postgresql+pg8000":
                _engine = create_engine(url, poolclass=NullPool)
            else:
                _engine = create_engine(
                    url,
                    pool_pre_ping=True,
                    pool_size=settings.database_pool_size,
                    max_overflow=settings.database_max_overflow,
                    pool_timeout=settings.database_pool_timeout_seconds,
                    pool_recycle=1800,
                )
        return _engine


def dispose_engine() -> None:
    if _engine is not None:
        _engine.dispose()


def SessionLocal() -> Session:
    return Session(get_engine(), expire_on_commit=False)


def get_db():
    with SessionLocal() as db:
        yield db
