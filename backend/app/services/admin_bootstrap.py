"""Create the first administrator when explicitly enabled for deployment."""

from pydantic import ValidationError
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app import models as m
from app.core.config import settings
from app.database.session import SessionLocal
from app.schemas.auth import CredentialsRequest
from app.services.auth import hash_password


def add_administrator(db: Session, email: str, password: str, display_name: str) -> None:
    user = m.CloudpathUser(email=email, password_hash=hash_password(password), is_admin=True)
    db.add(user)
    db.flush()
    db.add(m.Learner(user_id=user.id, display_name=display_name))


def bootstrap_first_administrator() -> bool:
    with SessionLocal.begin() as db:
        # Serialize first-time setup across service instances sharing the database.
        db.execute(text("SELECT pg_advisory_xact_lock(6724913586154070105)"))
        if db.scalar(select(m.CloudpathUser.id).where(m.CloudpathUser.is_admin).limit(1)) is not None:
            return False

        try:
            credentials = CredentialsRequest(email=settings.admin_email or "", password=settings.admin_password or "")
        except ValidationError:
            raise ValueError("Initial administrator setup requires a valid ADMIN_EMAIL and an ADMIN_PASSWORD of 8 to 128 characters.") from None

        email = credentials.email
        if db.scalar(select(m.CloudpathUser.id).where(func.lower(m.CloudpathUser.email) == email)) is not None:
            raise ValueError("ADMIN_EMAIL belongs to an existing account. Initial administrator setup requires an unused email.")

        add_administrator(db, email, credentials.password, settings.admin_display_name.strip())
        return True
