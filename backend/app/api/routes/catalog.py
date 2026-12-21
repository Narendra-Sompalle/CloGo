import asyncio
from collections import defaultdict
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import Field
from sqlalchemy import false, func, select, exists
from sqlalchemy.orm import Session, load_only, selectinload
from typing import Literal
from app import models as m
from app.services.course_concepts import course_concepts, path_memberships
from app.database.session import get_db
from app.api.dependencies import current_learner, page, topic_detail, topic_details
from app.services.course_assets import asset_url
from app.services.certification_roadmaps import roadmap_responses
from app.schemas.common import RequestModel
from app.services.catalog_visibility import (
    expired_catalog_items,
    expired_credential_condition,
    matches_expired_credential,
    published_course_condition,
    published_roadmaps,
)
from app.schemas.responses import (
    CredentialDirectoryResponse,
    CredentialPathwayResponse,
    JourneyResponse,
    PathDetailResponse,
    PathSummaryResponse,
    ProviderResponse,
    TopicResponse,
)

router = APIRouter()


@router.get("/api/v1/providers", tags=["catalog"], response_model=list[ProviderResponse])
def providers(db: Session = Depends(get_db)):
    return db.scalars(select(m.Provider).order_by(m.Provider.name)).all()


@router.get("/api/v1/catalog", tags=["catalog"])
def learning_catalog(actor=Depends(current_learner), db: Session = Depends(get_db), *, include_content: bool = True):
    """Return the learner catalog in one request for the browse screen."""
    provider_rows = db.scalars(select(m.Provider).order_by(m.Provider.name)).all()
    paths = db.scalars(
        select(m.CertificationPath)
        .where(published_course_condition())
        .order_by(m.CertificationPath.position, m.CertificationPath.name)
    ).all()
    path_ids = [path.id for path in paths]
    memberships = _path_topics(db, path_ids, include_content=include_content)
    topics_by_id = topic_details(db, (topic for rows in memberships.values() for _, topic in rows),
                                 include_content=include_content)
    credentials = _path_credentials_by_id(db, path_ids)
    assets_by_path = defaultdict(list)
    if path_ids:
        assets = db.scalars(
            select(m.CertificationAsset)
            .where(m.CertificationAsset.certification_path_id.in_(path_ids))
            .order_by(
                m.CertificationAsset.certification_path_id,
                m.CertificationAsset.is_primary.desc(),
                m.CertificationAsset.created_at,
                m.CertificationAsset.id,
            )
        )
        for asset in assets:
            assets_by_path[asset.certification_path_id].append({
                "id": str(asset.id),
                "asset_type": asset.asset_type,
                "public_url": asset_url(asset),
                "alt_text": asset.alt_text,
                "is_primary": asset.is_primary,
                "mime_type": asset.mime_type,
            })
    provider_names = {provider.id: provider.name for provider in provider_rows}
    return {
        "providers": [{"id": item.id, "name": item.name} for item in provider_rows],
        "paths": [
            {
                **_path_response(path, memberships[path.id], credentials[path.id], topics_by_id),
                "provider_name": provider_names[path.provider_id],
                "assets": assets_by_path[path.id],
            }
            for path in paths
        ],
    }


@router.get("/api/v1/public/catalog", tags=["catalog"])
def public_learning_catalog(db: Session = Depends(get_db)):
    """Course discovery metadata without lesson bodies."""
    paths = db.execute(select(m.CertificationPath, m.Provider.name,
        select(func.count()).select_from(m.PathTopic).where(
            m.PathTopic.path_id == m.CertificationPath.id).scalar_subquery().label('topic_count'))
        .join(m.Provider, m.Provider.id == m.CertificationPath.provider_id)
        .where(published_course_condition())
        .order_by(m.CertificationPath.position, m.CertificationPath.name)).all()
    assets = db.scalars(select(m.CertificationAsset)
        .where(m.CertificationAsset.certification_path_id.in_([path.id for path, _, _ in paths]),
               m.CertificationAsset.asset_type.in_(['cover', 'logo']))
        .order_by(m.CertificationAsset.is_primary.desc(), m.CertificationAsset.created_at)).all() if paths else []
    credentials_by_path: dict[str, list[dict[str, str | None]]] = {}
    if paths:
        credential_rows = db.execute(
            select(m.PathCredential.path_id, m.Credential.id, m.Credential.name, m.Credential.code)
            .join(m.Credential, m.Credential.id == m.PathCredential.credential_id)
            .where(m.PathCredential.path_id.in_([path.id for path, _, _ in paths]))
            .order_by(m.PathCredential.path_id, m.PathCredential.position)
        ).all()
        for path_id, credential_id, name, code in credential_rows:
            credentials_by_path.setdefault(path_id, []).append(
                {"id": str(credential_id), "name": name, "code": code}
            )
    cover_by_path = {}
    for asset in assets:
        current = cover_by_path.get(asset.certification_path_id)
        if current is None or (asset.asset_type == 'cover' and current.asset_type != 'cover'):
            cover_by_path[asset.certification_path_id] = asset
    return {'items': [{'id': path.id, 'provider': provider, 'name': path.name,
        'level': path.level, 'hours': path.estimated_hours, 'description': path.description,
        'topic_count': count,
        'image_url': asset_url(cover_by_path[path.id]) if path.id in cover_by_path else None,
        'image_alt': cover_by_path[path.id].alt_text if path.id in cover_by_path else path.name,
        'credentials': credentials_by_path.get(path.id, [])}
        for path, provider, count in paths]}


class GuestPreviewQuestion(RequestModel):
    question: str = Field(min_length=1, max_length=500)


@router.get("/api/v1/public/courses/{path_id}/preview", tags=["catalog"])
def public_course_preview(path_id: str, request: Request, response: Response, db: Session = Depends(get_db)):
    from app.services.course_preview import (
        guest_network_key, guest_questions_remaining, opening_page, preview_ai_available,
    )

    course, topic = opening_page(db, path_id)
    lesson = None
    if topic is not None:
        memberships = path_memberships(db, course.id)
        section, count = next((
            (title or concept.title, len(ids))
            for concept in course_concepts(memberships)
            for title, ids in concept.sections.items()
            if topic.id in ids
        ), (None, len(memberships)))
        detail = topic_detail(db, topic)
        lesson = {
            field: detail[field] for field in (
                "id", "title", "duration_minutes", "summary", "example", "content_html", "terms", "documentation_links",
            )
        }
        lesson.update(section=section, section_topic_count=count)
    key = guest_network_key(request)
    available = topic is not None and key is not None and preview_ai_available()
    response.headers["Cache-Control"] = "private, no-store"
    return {
        "id": course.id, "name": course.name, "description": course.description,
        "provider": course.provider.name, "level": course.level, "hours": course.estimated_hours,
        "credentials": [{"name": entry["name"], "code": entry["exam_code"]} for entry in _path_credentials(db, course.id)],
        "lesson": lesson,
        "ai_available": available, "ai_remaining": guest_questions_remaining(db, key) if available and key else 0,
    }


@router.post("/api/v1/public/courses/{path_id}/preview/ask", tags=["ai"])
async def ask_public_course_preview(
    path_id: str, payload: GuestPreviewQuestion, request: Request, response: Response,
    db: Session = Depends(get_db),
):
    from app.services.course_preview import (
        answer_guest_question, guest_network_key, guest_questions_remaining, opening_page,
        preview_ai_available, release_guest_question, reserve_guest_question,
    )

    _, topic = opening_page(db, path_id)
    if topic is None:
        raise HTTPException(404, "This course does not have a published opening lesson.")
    key = guest_network_key(request)
    if key is None or not preview_ai_available():
        raise HTTPException(503, "The guest AI tutor is temporarily unavailable.")
    reserve_guest_question(db, key)
    try:
        answer = await answer_guest_question(topic, payload.question)
    except (Exception, asyncio.CancelledError):
        db.rollback()
        release_guest_question(db, key)
        raise
    remaining = guest_questions_remaining(db, key)
    response.headers["Cache-Control"] = "private, no-store"
    return {"answer": answer, "remaining": remaining}


@router.get("/api/v1/certification-journeys", tags=["catalog"], response_model=list[JourneyResponse])
def certification_journeys(
    provider_id: str | None = None,
    provider: str | None = None,
    area: str | None = None,
    role: str | None = None,
    search: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    q = select(m.CertificationJourney)
    if provider_id:
        q = q.where(m.CertificationJourney.provider_id == provider_id)
    elif provider:
        # The frontend sends its selected display name as `provider`; keep the
        # stable-ID query parameter available for API consumers as well.
        q = q.join(m.Provider).where(m.Provider.name.ilike(provider))
    if area:
        q = q.where(m.CertificationJourney.area.ilike(f"%{area}%"))
    if role:
        q = q.where(m.CertificationJourney.role.ilike(f"%{role}%"))
    if search:
        q = q.where(
            m.CertificationJourney.title.ilike(f"%{search}%")
            | m.CertificationJourney.summary.ilike(f"%{search}%")
        )
    as_of = datetime.now(timezone.utc).date()
    rows = db.scalars(
        q.options(selectinload(m.CertificationJourney.steps))
        .order_by(m.CertificationJourney.title, m.CertificationJourney.id)
    )
    result = []
    for index, item in enumerate(published_roadmaps(db, rows, as_of)):
        if index >= offset:
            result.append(item)
        if len(result) == limit:
            break
    return roadmap_responses(db, result)


@router.get("/api/v1/credential-directory", tags=["catalog"], response_model=CredentialDirectoryResponse)
def credential_directory(
    provider_id: str | None = None,
    area: str | None = None,
    level: str | None = None,
    search: str | None = None,
    status: Literal["check_availability", "current", "retiring", "retired"] | None = None,
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    provider_id = provider_id.strip() if provider_id and provider_id.strip() else None
    category_query = select(m.CredentialCategory)
    if provider_id:
        category_query = category_query.where(
            m.CredentialCategory.provider_id == provider_id
        )
    if area:
        category_query = category_query.where(m.CredentialCategory.area == area)
    if level:
        category_query = category_query.where(m.CredentialCategory.level == level)
    categories = db.scalars(
        category_query.order_by(
            m.CredentialCategory.position, m.CredentialCategory.level
        )
    ).all()
    q = select(m.Credential).where(
        m.Credential.category_id.in_([c.id for c in categories])
    )
    if search:
        q = q.where(
            m.Credential.name.ilike(f"%{search}%")
            | m.Credential.code.ilike(f"%{search}%")
            | m.Credential.note.ilike(f"%{search}%")
        )
    as_of = datetime.now(timezone.utc).date()
    q = q.where(~expired_credential_condition(as_of))
    if status == "retired":
        # Expired credentials are retained for admin history but never shown
        # through the public directory.
        q = q.where(false())
    elif status == "retiring":
        q = q.where(
            m.Credential.status == "retiring",
            (m.Credential.status_effective_at.is_(None))
            | (m.Credential.status_effective_at > as_of),
        )
    elif status:
        q = q.where(m.Credential.status == status)
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    items = db.scalars(
        page(q.order_by(m.Credential.category_id, m.Credential.position), limit, offset)
    ).all()
    category_by_id = {c.id: c for c in categories}
    groups = {}
    for item in items:
        cat = category_by_id[item.category_id]
        key = (cat.provider_id, cat.area, cat.level)
        group = groups.setdefault(
            key,
            {
                "provider_id": cat.provider_id,
                "area": cat.area,
                "level": cat.level,
                "position": cat.position,
                "items": [],
            },
        )
        group["items"].append(
            {
                "id": item.id,
                "provider_id": cat.provider_id,
                "code": item.code,
                "name": item.name,
                "url": item.url,
                "note": item.note,
                "kind": item.kind,
                "status": (
                    "retired"
                    if item.status == "retiring"
                    and item.status_effective_at is not None
                    and item.status_effective_at <= as_of
                    else item.status
                ),
                "status_note": item.status_note,
                "status_effective_at": item.status_effective_at,
                "prerequisite_credential_ids": db.scalars(select(m.CredentialPrerequisite.prerequisite_credential_id).where(
                    m.CredentialPrerequisite.credential_id == item.id
                )).all(),
            }
        )
    return {
        "items": sorted(groups.values(), key=lambda x: (x["position"], x["provider_id"], x["level"])),
        "pagination": {"limit": limit, "offset": offset, "total": total},
    }


@router.get("/api/v1/credential-pathways", tags=["catalog"], response_model=list[CredentialPathwayResponse])
def credential_pathways(provider_id: str, db: Session = Depends(get_db)):
    as_of = datetime.now(timezone.utc).date()
    expired_items = expired_catalog_items(db, provider_id, as_of)
    rows = db.scalars(
        select(m.CredentialPathway)
        .where(m.CredentialPathway.provider_id == provider_id)
        .order_by(m.CredentialPathway.position)
    ).all()
    result = []
    for pathway in rows:
        steps = db.scalars(
            select(m.CredentialPathwayStep)
            .where(m.CredentialPathwayStep.pathway_id == pathway.id)
            .order_by(m.CredentialPathwayStep.position)
        ).all()
        active_steps = [
            step.label for step in steps
            if not matches_expired_credential(step.label, step.label, expired_items)
        ]
        if active_steps:
            result.append({"title": pathway.title, "steps": active_steps})
    return result


@router.get("/api/v1/paths", tags=["catalog"], response_model=list[PathSummaryResponse])
def paths(
    provider_id: str | None = None,
    level: str | None = None,
    search: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    q = select(m.CertificationPath).where(published_course_condition())
    if provider_id:
        q = q.where(m.CertificationPath.provider_id == provider_id)
    if level:
        q = q.where(m.CertificationPath.level == level)
    if search:
        linked_credential_match = exists(
            select(1)
            .select_from(m.PathCredential)
            .join(m.Credential, m.Credential.id == m.PathCredential.credential_id)
            .where(
                m.PathCredential.path_id == m.CertificationPath.id,
                (m.Credential.code.ilike(f"%{search}%"))
                | m.Credential.name.ilike(f"%{search}%"),
            )
        )
        q = q.where(
            m.CertificationPath.name.ilike(f"%{search}%")
            | m.CertificationPath.description.ilike(f"%{search}%")
            | linked_credential_match
        )
    rows = db.scalars(
        page(q.order_by(m.CertificationPath.position, m.CertificationPath.name), limit, offset)
    ).all()
    return [
        {
            "id": x.id,
            "provider_id": x.provider_id,
            "slug": x.slug,
            "name": x.name,
            "level": x.level,
            "description": x.description,
            "estimated_hours": x.estimated_hours,
            "position": x.position,
            "is_published": x.is_published,
            "topics_count": db.scalar(
                select(func.count())
                .select_from(m.PathTopic)
                .where(m.PathTopic.path_id == x.id)
            ),
            "credentials": _path_credentials(db, x.id),
        }
        for x in rows
    ]


@router.get("/api/v1/paths/{path_id}", tags=["catalog"], response_model=PathDetailResponse, dependencies=[Depends(current_learner)])
def path_detail(path_id: str, db: Session = Depends(get_db)):
    path = db.get(m.CertificationPath, path_id)
    has_linked_credential = db.scalar(
        select(m.PathCredential.path_id).where(m.PathCredential.path_id == path_id).limit(1)
    ) if path else None
    if not path or not path.is_published or has_linked_credential is None:
        raise HTTPException(404, "Path not found")
    rows = _path_topics(db, [path_id])[path_id]
    return _path_response(path, rows, _path_credentials(db, path_id), topic_details(db, (topic for _, topic in rows)))


def _path_topics(db: Session, path_ids: list[str], *, include_content: bool = True):
    memberships = defaultdict(list)
    if not path_ids:
        return memberships
    query = (
        select(m.PathTopic, m.Topic)
        .join(m.Topic, m.Topic.id == m.PathTopic.topic_id)
        .where(m.PathTopic.path_id.in_(path_ids))
        .order_by(m.PathTopic.path_id, m.PathTopic.position)
    )
    if not include_content:
        query = query.options(load_only(m.Topic.id, m.Topic.slug, m.Topic.title, m.Topic.duration_minutes,
            m.Topic.summary, m.Topic.example, m.Topic.simple_explanation, m.Topic.simple_example))
    for membership, topic in db.execute(query):
        memberships[membership.path_id].append((membership, topic))
    return memberships


def _path_response(path, memberships, credentials, topics):
    return {
        "id": path.id,
        "provider_id": path.provider_id,
        "slug": path.slug,
        "name": path.name,
        "level": path.level,
        "description": path.description,
        "estimated_hours": path.estimated_hours,
        "position": path.position,
        "is_published": path.is_published,
        "credentials": credentials,
        "concepts": [concept.public() for concept in course_concepts([pt for pt, _ in memberships])],
        "topics": [
            {
                **topics[t.id],
                "position": pt.position,
                "is_required": pt.is_required,
                "placement": pt.placement,
            }
            for pt, t in memberships
        ],
    }


def _path_credentials(db: Session, path_id: str) -> list[dict]:
    return _path_credentials_by_id(db, [path_id])[path_id]


def _path_credentials_by_id(db: Session, path_ids: list[str]):
    credentials = defaultdict(list)
    if not path_ids:
        return credentials
    for path_id, credential, provider_id, provider_name in db.execute(
        select(m.PathCredential.path_id, m.Credential, m.CredentialCategory.provider_id, m.Provider.name)
        .select_from(m.PathCredential)
        .join(m.Credential, m.Credential.id == m.PathCredential.credential_id)
        .join(m.CredentialCategory, m.CredentialCategory.id == m.Credential.category_id)
        .join(m.Provider, m.Provider.id == m.CredentialCategory.provider_id)
        .where(m.PathCredential.path_id.in_(path_ids))
        .order_by(m.PathCredential.path_id, m.PathCredential.position, m.Credential.name)
    ):
        credentials[path_id].append({
            "id": credential.id,
            "provider_id": provider_id,
            "provider_name": provider_name,
            "exam_code": credential.code,
            "name": credential.name,
            "official_url": credential.url,
            "status": credential.status,
        })
    return credentials


@router.get("/api/v1/topics/{topic_id}", tags=["catalog"], response_model=TopicResponse, dependencies=[Depends(current_learner)])
def get_topic(topic_id: str, db: Session = Depends(get_db)):
    topic = db.get(m.Topic, topic_id)
    if not topic:
        raise HTTPException(404, "Topic not found")
    return topic_detail(db, topic)
