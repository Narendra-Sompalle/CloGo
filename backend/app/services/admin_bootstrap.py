"""Set up the administrator configured for the deployment."""

from typing import Literal

from pydantic import ValidationError
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app import models as m
from app.core.config import settings
from app.database.session import SessionLocal
from app.schemas.auth import CredentialsRequest
from app.services.auth import hash_password

DEFAULT_ADMIN_DISPLAY_NAME = "CloGo Administrator"


def add_administrator(db: Session, email: str, password: str, display_name: str) -> None:
    user = m.CloudpathUser(email=email, password_hash=hash_password(password), is_admin=True)
    db.add(user)
    db.flush()
    db.add(m.Learner(user_id=user.id, display_name=display_name))


def configure_administrator() -> Literal["created", "renamed"] | None:
    email = (settings.admin_email or "").strip().lower()
    display_name = settings.admin_display_name
    with SessionLocal.begin() as db:
        # Serialize administrator setup across service instances sharing the database.
        db.execute(text("SELECT pg_advisory_xact_lock(6724913586154070105)"))
        if email and display_name:
            profile = db.scalar(
                select(m.Learner)
                .join(m.CloudpathUser, m.CloudpathUser.id == m.Learner.user_id)
                .where(m.CloudpathUser.is_admin, func.lower(m.CloudpathUser.email) == email)
            )
            if profile is not None:
                if profile.display_name == display_name:
                    return None
                profile.display_name = display_name
                return "renamed"

        if not settings.admin_bootstrap_enabled:
            return None
        if db.scalar(select(m.CloudpathUser.id).where(m.CloudpathUser.is_admin).limit(1)) is not None:
            return None

        try:
            credentials = CredentialsRequest(email=settings.admin_email or "", password=settings.admin_password or "")
        except ValidationError:
            raise ValueError("Initial administrator setup requires a valid ADMIN_EMAIL and an ADMIN_PASSWORD of 8 to 128 characters.") from None

        email = credentials.email
        if db.scalar(select(m.CloudpathUser.id).where(func.lower(m.CloudpathUser.email) == email)) is not None:
            raise ValueError("ADMIN_EMAIL belongs to an existing account. Initial administrator setup requires an unused email.")

        add_administrator(db, email, credentials.password, display_name or DEFAULT_ADMIN_DISPLAY_NAME)
        return "created"
