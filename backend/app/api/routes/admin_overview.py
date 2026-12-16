from collections import Counter
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app import models as m
from app.database.session import get_db
from app.schemas.admin_overview import AdminCatalogFollowUp, AdminOrganizationOverview, AdminOverviewResponse
from app.services.auth import require_admin
from app.services.catalog_visibility import (
    course_has_credential,
    expired_credential_condition,
    published_course_condition,
    published_roadmaps,
)
from app.services.discussions import open_discussion_reports


router = APIRouter(prefix="/api/v1/admin", tags=["admin"], dependencies=[Depends(require_admin)])


@router.get("/overview", response_model=AdminOverviewResponse)
def overview(response: Response, db: Session = Depends(get_db)):
    response.headers["Cache-Control"] = "private, no-store"
    now = datetime.now(timezone.utc)
    registered, new_registrations = db.execute(
        select(
            func.count(),
            func.count().filter(m.CloudpathUser.created_at >= now - timedelta(days=30)),
        )
        .select_from(m.CloudpathUser)
        .join(m.Learner, m.Learner.user_id == m.CloudpathUser.id)
        .where(m.CloudpathUser.is_admin.is_(False), m.Learner.is_demo.is_(False))
    ).one()

    linked = course_has_credential()
    course_counts = {
        provider_id: (published, unpublished, unlinked)
        for provider_id, published, unpublished, unlinked in db.execute(
            select(
                m.CertificationPath.provider_id,
                func.count().filter(published_course_condition()),
                func.count().filter(linked, m.CertificationPath.is_published.is_(False)),
                func.count().filter(~linked),
            ).group_by(m.CertificationPath.provider_id)
        )
    }
    credential_counts = {
        provider_id: count for provider_id, count in db.execute(
            select(m.CredentialCategory.provider_id, func.count())
            .join(m.Credential, m.Credential.category_id == m.CredentialCategory.id)
            .where(~expired_credential_condition(now.date()))
            .group_by(m.CredentialCategory.provider_id)
        )
    }
    journeys = db.scalars(
        select(m.CertificationJourney).options(selectinload(m.CertificationJourney.steps))
    ).all()
    roadmap_counts = Counter(
        journey.provider_id for journey, _ in published_roadmaps(db, journeys, now.date())
    )
    course_total = sum(counts[0] for counts in course_counts.values())
    roadmap_total = sum(roadmap_counts.values())

    return AdminOverviewResponse(
        generated_at=now,
        registered_learners=registered,
        new_learners_30_days=new_registrations,
        published_courses=course_total,
        published_roadmaps=roadmap_total,
        open_reports=db.scalar(select(func.count()).select_from(open_discussion_reports().subquery())),
        organizations=[
            AdminOrganizationOverview(
                id=provider.id,
                name=provider.name,
                directory_certifications=credential_counts.get(provider.id, 0),
                published_courses=course_counts.get(provider.id, (0, 0, 0))[0],
                published_roadmaps=roadmap_counts[provider.id],
            )
            for provider in db.scalars(select(m.Provider).order_by(func.lower(m.Provider.name), m.Provider.id))
        ],
        follow_up=AdminCatalogFollowUp(
            unpublished_courses=sum(counts[1] for counts in course_counts.values()),
            unlinked_paths=sum(counts[2] for counts in course_counts.values()),
            hidden_roadmaps=len(journeys) - roadmap_total,
        ),
    )
