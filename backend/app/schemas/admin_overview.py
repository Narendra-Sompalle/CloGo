from datetime import datetime

from pydantic import BaseModel


class AdminOrganizationOverview(BaseModel):
    id: str
    name: str
    directory_certifications: int
    published_courses: int
    published_roadmaps: int


class AdminCatalogFollowUp(BaseModel):
    unpublished_courses: int
    unlinked_paths: int
    hidden_roadmaps: int


class AdminOverviewResponse(BaseModel):
    generated_at: datetime
    registered_learners: int
    new_learners_30_days: int
    published_courses: int
    published_roadmaps: int
    open_reports: int
    organizations: list[AdminOrganizationOverview]
    follow_up: AdminCatalogFollowUp
