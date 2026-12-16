"""Concepts and reading groups projected from an ordered course."""
from dataclasses import dataclass, field
import hashlib
import json

from sqlalchemy import select

from app import models as m


def _title_key(title: str) -> str:
    return " ".join(title.split()).casefold()


@dataclass
class CourseConcept:
    id: str
    title: str
    sections: dict[str, list[str]] = field(default_factory=dict)

    @property
    def topic_ids(self) -> list[str]:
        return [topic_id for group in self.sections.values() for topic_id in group]

    def public(self) -> dict:
        return {
            "id": self.id,
            "title": self.title,
            "sections": [{"title": title, "topic_ids": ids} for title, ids in self.sections.items()],
        }


def course_concepts(memberships: list[m.PathTopic]) -> list[CourseConcept]:
    if not any(link.lesson_title and link.concept_title for link in memberships):
        return []
    concepts = {}
    for link in memberships:
        lesson = link.lesson_title or ""
        title, separator, section = (link.concept_title or "Additional topics").partition(" / ")
        key = (_title_key(lesson), _title_key(title))
        if key not in concepts:
            identity = hashlib.sha256(json.dumps(key).encode()).hexdigest()[:32]
            concepts[key] = CourseConcept(identity, title.strip())
        concept = concepts[key]
        name = section.strip() if separator else ""
        canonical_name = next((existing for existing in concept.sections if _title_key(existing) == _title_key(name)), name)
        concept.sections.setdefault(canonical_name, []).append(link.topic_id)
    return list(concepts.values())


def path_memberships(db, path_id: str) -> list[m.PathTopic]:
    return list(db.scalars(select(m.PathTopic).where(
        m.PathTopic.path_id == path_id,
    ).order_by(m.PathTopic.position)))
