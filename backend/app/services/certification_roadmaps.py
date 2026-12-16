import re
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import models as m
from app.schemas.roadmaps import AdminRoadmapStepIn, RoadmapDetails
from app.services.roadmap_links import link_roadmap_step, roadmap_step_credential_ids


_EXAM_CODE = re.compile(r"(?=[A-Z0-9_.-]*[0-9])[A-Z0-9][A-Z0-9_.-]*(?: \(beta\))?", re.IGNORECASE)


def _identity(value: str | None) -> str:
    return re.sub(r"[^A-Z0-9]", "", (value or "").upper())


def optional_foundation(db: Session, provider_id: str, step: AdminRoadmapStepIn):
    credential = db.scalar(
        select(m.Credential)
        .join(m.CredentialCategory, m.CredentialCategory.id == m.Credential.category_id)
        .where(
            m.CredentialCategory.provider_id == provider_id,
            func.lower(m.CredentialCategory.level).in_(("foundational", "fundamentals")),
            m.Credential.status != "retired",
            ~(
                (m.Credential.status == "retiring")
                & m.Credential.status_effective_at.is_not(None)
                & (m.Credential.status_effective_at <= datetime.now(timezone.utc).date())
            ),
        )
        .order_by(m.CredentialCategory.position, m.Credential.position)
        .limit(1)
    )
    if credential is None:
        return None
    if (
        (credential.code and _identity(credential.code) in _identity(step.exam))
        or _identity(credential.name) in _identity(step.name)
    ):
        return None
    return AdminRoadmapStepIn(
        name=credential.name,
        exam=credential.code or "Foundational",
        note="Optional foundation for learners who are new to this provider.",
        url=credential.url or "",
        optional=True,
    )


def roadmap_credentials(db: Session, provider_id: str):
    return db.scalars(
        select(m.Credential)
        .join(m.CredentialCategory, m.CredentialCategory.id == m.Credential.category_id)
        .where(m.CredentialCategory.provider_id == provider_id)
        .order_by(m.Credential.position, m.Credential.id)
    ).all()


def save_roadmap(
    db: Session,
    journey: m.CertificationJourney,
    details: RoadmapDetails,
    credentials,
    *,
    add_foundation: bool = False,
    provider_changed: bool = False,
) -> None:
    journey.area = details.area
    journey.role = details.role
    journey.title = details.title
    journey.summary = details.summary
    db.flush()

    steps = details.steps
    if add_foundation and len(steps) == 1:
        foundation = optional_foundation(db, journey.provider_id, steps[0])
        if foundation:
            steps = [foundation, *steps]

    remaining = list(db.scalars(
        select(m.CertificationJourneyStep)
        .where(m.CertificationJourneyStep.journey_id == journey.id)
        .order_by(m.CertificationJourneyStep.position)
    ))
    retained = []
    for position, step in enumerate(steps):
        current = next((row for row in remaining if (
            _identity(row.name) == _identity(step.name)
            and _identity(row.exam) == _identity(step.exam)
        )), None)
        if current is None:
            current = next((row for row in remaining if (
                _identity(row.name) == _identity(step.name)
                or (_EXAM_CODE.fullmatch(step.exam) and _identity(row.exam) == _identity(step.exam))
            )), None)
        if current is not None:
            remaining.remove(current)
            if current.position != position:
                # Free positions before an insert or reorder hits the unique constraint.
                current.position = -current.position - 1
        retained.append(current)
    for row in remaining:
        db.delete(row)
    db.flush()

    by_code = {}
    by_name = {}
    for credential in credentials:
        if credential.code:
            by_code.setdefault(_identity(credential.code), credential.id)
        by_name.setdefault(_identity(credential.name), credential.id)

    links = []
    for position, (step, current) in enumerate(zip(steps, retained)):
        row = current if current is not None else m.CertificationJourneyStep(journey_id=journey.id)
        row.position = position
        row.name, row.exam, row.note, row.url = step.name, step.exam, step.note, step.url
        row.is_optional, row.is_required = step.optional, step.required
        db.add(row)
        credential_id = (
            by_code.get(_identity(step.exam)) if _EXAM_CODE.fullmatch(step.exam) else None
        ) or by_name.get(_identity(step.name))
        if credential_id is not None or provider_changed:
            links.append((row, credential_id))

    if links:
        db.flush()
        for row, credential_id in links:
            link_roadmap_step(db, row.id, credential_id)


def roadmap_responses(db: Session, journeys_and_steps):
    links = roadmap_step_credential_ids(
        db, [step.id for _, steps in journeys_and_steps for step in steps]
    )
    return [
        {
            "id": journey.id,
            "provider_id": journey.provider_id,
            "area": journey.area,
            "role": journey.role,
            "title": journey.title,
            "summary": journey.summary,
            "steps": [
                {
                    "id": step.id,
                    "credential_id": links.get(step.id),
                    "name": step.name,
                    "exam": step.exam,
                    "exam_code": step.exam if _EXAM_CODE.fullmatch(step.exam) else None,
                    "note": step.note,
                    "url": step.url,
                    "optional": step.is_optional,
                    "required": step.is_required,
                }
                for step in steps
            ],
        }
        for journey, steps in journeys_and_steps
    ]
