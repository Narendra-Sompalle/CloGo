"""Visibility rules shared by the learner catalog and admin overview."""

import re

from sqlalchemy import and_, exists, or_, select
from sqlalchemy.orm import Session

from app import models as m


def course_has_credential():
    return exists(select(1).where(m.PathCredential.path_id == m.CertificationPath.id))


def published_course_condition():
    return and_(m.CertificationPath.is_published.is_(True), course_has_credential())


def expired_credential_condition(as_of):
    return or_(
        m.Credential.status == "retired",
        and_(
            m.Credential.status == "retiring",
            m.Credential.status_effective_at.is_not(None),
            m.Credential.status_effective_at <= as_of,
        ),
    )


def _normalised_catalog_text(value: str | None) -> str:
    return re.sub(r"[^A-Z0-9]", "", (value or "").upper())


def expired_catalog_items(db: Session, provider_id: str, as_of):
    return db.execute(
        select(m.Credential.code, m.Credential.name)
        .join(m.CredentialCategory, m.CredentialCategory.id == m.Credential.category_id)
        .where(
            m.CredentialCategory.provider_id == provider_id,
            expired_credential_condition(as_of),
        )
    ).all()


def matches_expired_credential(value: str, name: str, expired_items) -> bool:
    normalized_value = _normalised_catalog_text(value)
    normalized_name = _normalised_catalog_text(name)
    return any(
        (code and _normalised_catalog_text(code) in normalized_value)
        or (
            bool(_normalised_catalog_text(expired_name))
            and (
                _normalised_catalog_text(expired_name) in normalized_name
                or _normalised_catalog_text(expired_name) in normalized_value
            )
        )
        for code, expired_name in expired_items
    )


def published_roadmaps(db: Session, journeys, as_of):
    expired_by_provider = {}
    for journey in journeys:
        if journey.provider_id not in expired_by_provider:
            expired_by_provider[journey.provider_id] = expired_catalog_items(db, journey.provider_id, as_of)
        expired_items = expired_by_provider[journey.provider_id]
        steps = [
            step for step in journey.steps
            if not matches_expired_credential(step.exam, step.name, expired_items)
        ]
        if steps:
            yield journey, steps
