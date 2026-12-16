import json
from io import BytesIO
from pathlib import Path

import pytest
from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient
from sqlalchemy import select, text

from app import models as m
from app.api.routes import content
from app.core.config import settings
from app.database.session import get_db
from app.main import app
from app.services.auth import require_admin


_API = "/api/v1/content/certification-journeys"
_FILES = Path(__file__).resolve().parents[2] / "frontend/public/roadmaps"


def _upload(client, payload):
    return client.post(
        f"{_API}/import", files={"file": ("roadmaps.json", json.dumps(payload), "application/json")}
    )


def test_roadmap_files_publish_and_reimport(db_factory, monkeypatch):
    def test_db():
        with db_factory() as db:
            yield db

    monkeypatch.setattr(settings, "public_writes_enabled", True)
    monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
    client = TestClient(app)
    template = json.loads((_FILES / "template.json").read_text())
    assert _upload(client, template).status_code == 401
    monkeypatch.setitem(app.dependency_overrides, require_admin, lambda: None)

    with db_factory() as db:
        db.execute(text("ALTER TABLE certification_journey_steps ADD COLUMN credential_id CHAR(32)"))
        provider = m.Provider(id="azure", slug="microsoft-azure", name="Microsoft Azure")
        db.add(provider)
        db.flush()
        category = m.CredentialCategory(provider_id=provider.id, area="Cloud", level="Fundamentals", position=0)
        db.add(category)
        db.flush()
        credential = m.Credential(category_id=category.id, code="AZ-900", name="Azure Fundamentals",
                                  status="current", position=0)
        db.add(credential)
        db.commit()
        credential_id = str(credential.id)

    for name, count in (("azure.json", 7), ("aws.json", 8), ("gcp.json", 12), ("template.json", 1)):
        payload = json.loads((_FILES / name).read_text())
        initial = _upload(client, payload)
        assert initial.status_code == 200, initial.text
        assert initial.json()["created"] == count
        assert initial.json()["provider_created"] == (name != "azure.json")
        second = _upload(client, payload)
        assert second.status_code == 200, second.text
        assert (second.json()["created"], second.json()["updated"]) == (0, count)

    journeys = client.get(_API).json()
    assert len(journeys) == 28
    azure = next(row for row in journeys if row["id"] == "azure-admin")
    assert azure["steps"][0]["credential_id"] == credential_id

    payload = json.loads((_FILES / "azure.json").read_text())
    renamed = next(row for row in payload["roadmaps"] if row["id"] == azure["id"])
    renamed["title"] = "Updated Azure administration roadmap"
    renamed["steps"].reverse()
    payload["roadmaps"] = [renamed]
    assert _upload(client, payload).json()["updated"] == 1
    public = client.get("/api/v1/certification-journeys", params={"provider_id": "azure"}).json()
    assert len(public) == 7
    current = next(row for row in public if row["id"] == azure["id"])
    assert current["title"] == renamed["title"]
    assert [step["id"] for step in current["steps"]] == [step["id"] for step in reversed(azure["steps"])]
    assert current["steps"][1]["credential_id"] == credential_id

    manual = client.put(f"{_API}/{azure['id']}", json={
        **{key: renamed[key] for key in ("area", "role", "summary")},
        "provider_id": "azure",
        "title": "Manually edited introduction to Azure",
        "steps": renamed["steps"][:1],
    })
    assert manual.status_code == 200, manual.text
    current = next(row for row in client.get(_API).json() if row["id"] == azure["id"])
    assert current["title"] == "Manually edited introduction to Azure"
    assert current["steps"][0]["exam"] == "AZ-104"
    assert len(current["steps"]) == 1
    created = client.post(_API, json={
        **{key: renamed[key] for key in ("area", "role", "summary", "title")},
        "provider_id": "azure",
        "steps": renamed["steps"][:1],
    })
    assert created.status_code == 201, created.text
    current = next(row for row in client.get(_API).json() if row["id"] == created.json()["id"])
    assert [step["exam"] for step in current["steps"]] == ["AZ-900", "AZ-104"]


def test_invalid_import_and_conflicts_leave_catalog_intact(db_factory, monkeypatch):
    monkeypatch.setattr(settings, "public_writes_enabled", True)
    payload = json.loads((_FILES / "template.json").read_text())
    with db_factory() as db:
        payload["roadmaps"][0]["steps"][0]["url"] = "ftp://example.org/cert"

        def upload():
            file = UploadFile(BytesIO(json.dumps(payload).encode()), filename="test.json")
            return content.import_certification_journeys(file, db)

        with pytest.raises(HTTPException) as invalid:
            upload()
        assert invalid.value.status_code == 422
        assert "roadmaps.0.steps.0.url" in invalid.value.detail["details"]
        assert db.scalar(select(m.Provider)) is None

        payload["roadmaps"][0]["steps"][0]["url"] = ""
        upload()
        payload["provider"] = {"slug": "another-organization", "name": "Another organization"}
        with pytest.raises(HTTPException) as conflict:
            upload()
        assert conflict.value.status_code == 409
        assert "roadmaps.0.id" in conflict.value.detail["details"]
        assert db.get(m.Provider, "another-organization") is None
