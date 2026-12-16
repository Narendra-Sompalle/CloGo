from datetime import datetime, timedelta, timezone

from fastapi import Response
from fastapi.testclient import TestClient

from app import models as m
from app.api.routes.admin_overview import overview
from app.api.routes.catalog import certification_journeys, credential_directory, public_learning_catalog
from app.main import app
from app.services.auth import get_current_user


def test_admin_overview_matches_public_counts_and_counts_unpaged_totals(db_factory):
    now = datetime.now(timezone.utc)
    with db_factory() as db:
        provider = m.Provider(id="cloud", slug="cloud", name="Cloud Institute")
        db.add_all([provider, m.Provider(id="other", slug="other", name="Other Institute")])
        category = m.CredentialCategory(provider_id=provider.id, area="Cloud", level="Fundamentals", position=0)
        db.add(category)
        db.flush()
        credentials = [
            m.Credential(category_id=category.id, code=f"CLOUD-{index}", name=f"Cloud exam {index}",
                         status="current", position=index)
            for index in range(205)
        ]
        db.add_all(credentials + [
            m.Credential(category_id=category.id, code="OLD-800", name="Retired exam", status="retired", position=205),
            m.Credential(category_id=category.id, code="OLD-900", name="Expired exam", status="retiring",
                         status_effective_at=now.date(), position=206),
            m.Credential(category_id=category.id, code="FUTURE-900", name="Soon retiring", status="retiring",
                         status_effective_at=(now + timedelta(days=1)).date(), position=207),
        ])
        db.flush()
        for name, published in (("live", True), ("draft", False), ("unlinked", True)):
            path = m.CertificationPath(id=name, slug=name, name=name, provider_id=provider.id,
                                       level="Beginner", description="Example path", estimated_hours=1,
                                       is_published=published)
            db.add(path)
            if name != "unlinked":
                path.credential_links.append(m.PathCredential(credential_id=credentials[0].id, position=0))
            if name == "live":
                path.credential_links.append(m.PathCredential(credential_id=credentials[1].id, position=1))

        for index in range(107):
            journey = m.CertificationJourney(id=f"path-{index}", title=f"Path {index}", provider_id=provider.id,
                                             role="Engineer", summary="Example roadmap")
            db.add(journey)
            if index < 106:
                journey.steps.append(m.CertificationJourneyStep(
                    position=0, name="Cloud exam 0", exam="CLOUD-0", note="", url=""
                ))
            else:
                journey.steps.append(m.CertificationJourneyStep(
                    position=0, name="Expired exam", exam="OLD-900", note="", url=""
                ))
        db.add(m.CertificationJourney(id="empty", title="Empty", provider_id=provider.id,
                                     role="Engineer", summary="No milestones yet"))

        learners = []
        for email, age, admin, demo in (
            ("new", 1, False, False), ("old", 45, False, False),
            ("admin", 0, True, False), ("demo", 0, False, True),
        ):
            account = m.CloudpathUser(email=f"{email}@example.test", password_hash="unused",
                                      is_admin=admin, created_at=now - timedelta(days=age))
            learners.append(m.Learner(user=account, is_demo=demo))
        db.add_all([*learners, m.Learner()])
        db.flush()
        for category_name, status, count in (("discussion_abuse", "open", 22), ("discussion_abuse", "resolved", 1), ("general", "open", 1)):
            db.add_all([
                m.SupportTicket(learner_id=learners[0].id, category=category_name, status=status,
                                subject="Test ticket", message="Example report")
                for _ in range(count)
            ])
        db.commit()

        response = Response()
        summary = overview(response, db)
        assert response.headers["cache-control"] == "private, no-store"
        assert (summary.registered_learners, summary.new_learners_30_days) == (2, 1)
        assert summary.open_reports == 22
        assert summary.published_courses == len(public_learning_catalog(db)["items"]) == 1
        assert summary.published_roadmaps == (
            len(certification_journeys(limit=100, offset=0, db=db))
            + len(certification_journeys(limit=100, offset=100, db=db))
        ) == 106
        assert summary.organizations[0].directory_certifications == (
            credential_directory(provider_id=provider.id, limit=200, offset=0, db=db)["pagination"]["total"]
        ) == 206
        assert summary.organizations[0].published_courses == 1
        assert summary.organizations[0].published_roadmaps == 106
        assert summary.organizations[1].directory_certifications == 0
        assert summary.follow_up.model_dump() == {
            "unpublished_courses": 1,
            "unlinked_paths": 1,
            "hidden_roadmaps": 2,
        }


def test_admin_overview_requires_an_administrator(monkeypatch):
    client = TestClient(app)
    assert client.get("/api/v1/admin/overview").status_code == 401
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: m.CloudpathUser(is_admin=False))
    assert client.get("/api/v1/admin/overview").status_code == 403
