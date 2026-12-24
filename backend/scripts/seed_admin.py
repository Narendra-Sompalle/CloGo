"""Create/promote the configured initial Cloudpath administrator."""
from sqlalchemy import select

from app import models as m
from app.core.config import settings
from app.database.session import SessionLocal
from app.services.admin_bootstrap import DEFAULT_ADMIN_DISPLAY_NAME, add_administrator
from app.services.auth import hash_password


def main():
    email = (settings.admin_email or "").strip().lower()
    password = settings.admin_password or ""
    display_name = settings.admin_display_name or DEFAULT_ADMIN_DISPLAY_NAME
    if not email or len(password) < 8:
        raise SystemExit("Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 8 characters) in .env")
    db = SessionLocal()
    try:
        user = db.scalar(select(m.CloudpathUser).where(m.CloudpathUser.email.ilike(email)))
        if user is None:
            add_administrator(db, email, password, display_name)
        else:
            user.is_admin = True
            user.password_hash = hash_password(password)
            profile = db.scalar(select(m.Learner).where(m.Learner.user_id == user.id))
            if profile is None:
                db.add(m.Learner(user_id=user.id, display_name=display_name))
            elif settings.admin_display_name:
                profile.display_name = display_name
        db.commit()
        print(f"Administrator account ready: {email}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
