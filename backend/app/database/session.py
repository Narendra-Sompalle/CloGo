from sqlalchemy.orm import sessionmaker
from app.core.config import settings
from app.database.engine import create_database_engine

engine = create_database_engine(
    settings.database_url,
    pool_pre_ping=True,
    pool_size=settings.database_pool_size,
    max_overflow=settings.database_max_overflow,
    pool_timeout=settings.database_pool_timeout_seconds,
    pool_recycle=1800,
)
SessionLocal = sessionmaker(engine, expire_on_commit=False)

from app.database.base import Base

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
