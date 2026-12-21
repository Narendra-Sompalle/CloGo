"""Normalize PostgreSQL URLs for SQLAlchemy and Alembic."""

from sqlalchemy.engine import URL, make_url


def database_url(value: str) -> URL:
    url = make_url(value)
    if url.drivername in {"postgres", "postgresql"}:
        url = url.set(drivername="postgresql+psycopg")
    if url.drivername == "postgresql+psycopg" and url.query.get("channel_binding") == "require":
        from psycopg import pq

        if pq.version() < 130000:
            raise RuntimeError(
                "DATABASE_URL requires PostgreSQL channel binding. "
                "Install psycopg[binary] or upgrade libpq to version 13 or later."
            )
    return url
