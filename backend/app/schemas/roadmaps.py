from datetime import date
from uuid import UUID

from pydantic import Field, HttpUrl, TypeAdapter, ValidationInfo, field_validator, model_validator

from app.schemas.common import RequestModel


class AdminRoadmapStepIn(RequestModel):
    name: str = Field(min_length=1, max_length=250)
    exam: str = Field(min_length=1, max_length=120)
    note: str = Field(default="", max_length=2000)
    url: str = Field(default="", max_length=2000)
    optional: bool = False
    required: bool = False


class RoadmapDetails(RequestModel):
    area: str = Field(min_length=1, max_length=200)
    role: str = Field(min_length=1, max_length=200)
    title: str = Field(min_length=1, max_length=250)
    summary: str = Field(min_length=1, max_length=2000)
    steps: list[AdminRoadmapStepIn] = Field(min_length=1, max_length=50)


class AdminRoadmapIn(RoadmapDetails):
    provider_id: str = Field(min_length=1, max_length=50)


class RoadmapImportProvider(RequestModel):
    slug: str = Field(max_length=120, pattern=r"^[a-z0-9][a-z0-9-]*$")
    name: str = Field(min_length=1, max_length=200)


_http_url = TypeAdapter(HttpUrl)


class RoadmapImportStep(AdminRoadmapStepIn):
    optional: bool = Field(default=False, strict=True)
    required: bool = Field(default=False, strict=True)

    @field_validator("url")
    @classmethod
    def validate_link(cls, value: str) -> str:
        if value:
            _http_url.validate_python(value)
        return value

    @field_validator("required")
    @classmethod
    def validate_flags(cls, value: bool, info: ValidationInfo) -> bool:
        if value and info.data.get("optional"):
            raise ValueError("Choose either optional or required for this milestone")
        return value


class RoadmapImportEntry(RoadmapDetails):
    id: str = Field(max_length=120, pattern=r"^[a-z0-9][a-z0-9-]*$")
    steps: list[RoadmapImportStep] = Field(min_length=1, max_length=50)


class RoadmapImport(RequestModel):
    schema_version: int = Field(strict=True, ge=1, le=1)
    provider: RoadmapImportProvider
    roadmaps: list[RoadmapImportEntry] = Field(min_length=1, max_length=100)


class LearnerCredentialIn(RequestModel):
    credential_id: UUID
    earned_at: date
    source: str = Field(default="learner_reported", min_length=1, max_length=40)


class ProviderCertificationIn(RequestModel):
    provider_id: str | None = Field(default=None, min_length=1, max_length=120)
    provider: str | None = Field(default=None, min_length=1, max_length=200)
    credential_id: UUID | None = None
    credential_name: str | None = Field(default=None, min_length=1, max_length=300)
    exam_code: str | None = Field(default=None, min_length=1, max_length=120)
    earned_at: date
    expires_at: date | None = None

    @model_validator(mode="after")
    def validate_certification_identity_and_dates(self):
        if self.expires_at is not None and self.expires_at < self.earned_at:
            raise ValueError("expires_at must be on or after earned_at")
        if self.credential_id is None and not all(
            (self.provider, self.credential_name, self.exam_code)
        ):
            raise ValueError(
                "Provide credential_id or all of provider, credential_name, and exam_code"
            )
        return self
