"""Check reading access and mastery using the learner's graded attempts."""
from fastapi import HTTPException
from sqlalchemy import and_, func, select

from app import models as m
from app.services.course_concepts import course_concepts, path_memberships


def graded_attempts(db, learner_id):
    return db.scalars(select(m.QuizAttempt).where(
        m.QuizAttempt.learner_id == learner_id, m.QuizAttempt.passed.is_(True),
        m.QuizAttempt.total_questions > 0,
    ).order_by(m.QuizAttempt.attempted_at.desc(), m.QuizAttempt.id.desc()))


def mastered_attempts_by_topic(db, learner_id, path_id):
    grouped = bool(course_concepts(path_memberships(db, path_id)))
    result = {}
    for attempt in graded_attempts(db, learner_id):
        snapshot = attempt.review_snapshot or {}
        if snapshot.get("concept_id"):
            topic_ids = snapshot.get("concept_topic_ids", []) if snapshot.get("path_id") == path_id else []
        elif not grouped or snapshot.get("path_id") == path_id:
            topic_ids = [attempt.topic_id]
        else:
            topic_ids = []
        for topic_id in topic_ids:
            result.setdefault(topic_id, attempt)
    return result


def mastery_evidence(db, learner_id):
    """Separate course-specific concept results from legacy topic quiz results."""
    legacy = set()
    grouped = set()
    for attempt in graded_attempts(db, learner_id):
        snapshot = attempt.review_snapshot or {}
        if snapshot.get("concept_id"):
            grouped.update((snapshot.get("path_id"), topic_id) for topic_id in snapshot.get("concept_topic_ids", []))
        else:
            legacy.add(attempt.topic_id)
            grouped.add((snapshot.get("path_id"), attempt.topic_id))
    return legacy, grouped


def read_topic_ids(db, learner_id, path_id):
    return set(db.scalars(select(m.LearningActivity.topic_id).where(
        m.LearningActivity.learner_id == learner_id, m.LearningActivity.path_id == path_id,
        m.LearningActivity.event_type == "topic_read",
    )))


def last_lesson_topics(db, learner_id, path_id=None):
    activity = select(
        m.LearningActivity.path_id, m.LearningActivity.topic_id,
        m.LearningActivity.occurred_at.label("visited_at"), m.LearningActivity.id.label("visit_id"),
    ).where(
        m.LearningActivity.learner_id == learner_id,
        m.LearningActivity.event_type.in_(("topic_opened", "topic_read")),
    )
    # Existing lesson resumes predate per-course visit history.
    resume = select(
        m.LearnerResume.path_id, m.LearnerResume.topic_id, m.LearnerResume.updated_at, m.LearnerResume.learner_id,
    ).where(
        m.LearnerResume.learner_id == learner_id, m.LearnerResume.activity_type == "lesson",
        m.LearnerResume.state == "in_progress",
    )
    visits = activity.union_all(resume).subquery()
    order = func.row_number().over(
        partition_by=visits.c.path_id, order_by=(visits.c.visited_at.desc(), visits.c.visit_id.desc()),
    )
    ranked = select(visits.c.path_id, visits.c.topic_id, order.label("position")).join(
        m.PathTopic, and_(m.PathTopic.path_id == visits.c.path_id, m.PathTopic.topic_id == visits.c.topic_id),
    )
    if path_id is not None:
        ranked = ranked.where(visits.c.path_id == path_id)
    latest = ranked.subquery()
    return dict(db.execute(select(latest.c.path_id, latest.c.topic_id).where(latest.c.position == 1)).all())


def mastered_topic_ids(db, learner_id, path_id):
    return set(db.scalars(select(m.TopicProgress.topic_id).where(
        m.TopicProgress.learner_id == learner_id, m.TopicProgress.path_id == path_id,
        m.TopicProgress.status != "not_started",
    ))) & mastered_attempts_by_topic(db, learner_id, path_id).keys()


def require_concept_unlocked(concepts, concept, mastered):
    if set(concept.topic_ids) <= mastered:
        return
    for earlier in concepts:
        if earlier.id == concept.id:
            return
        if not set(earlier.topic_ids) <= mastered:
            raise HTTPException(409, f"Pass the {earlier.title} quiz to unlock this concept.")


def require_section_unlocked(concept, section_title, mastered):
    if set(concept.sections[section_title]) <= mastered:
        return
    for title, topic_ids in concept.sections.items():
        if title == section_title:
            return
        if not set(topic_ids) <= mastered:
            raise HTTPException(409, f"Pass the {title or concept.title} quiz to unlock this concept.")


def require_topic_unlocked(db, learner_id, path_id, topic_id, memberships=None):
    if memberships is None:
        memberships = path_memberships(db, path_id)
    ids = [link.topic_id for link in memberships]
    if topic_id not in ids:
        raise HTTPException(404, "Topic is not part of this learning path")
    mastered = mastered_topic_ids(db, learner_id, path_id)
    if topic_id in mastered:
        return
    concepts = course_concepts(memberships)
    if concepts:
        concept = next(concept for concept in concepts if topic_id in concept.topic_ids)
        require_concept_unlocked(concepts, concept, mastered)
        section_title = next(title for title, topic_ids in concept.sections.items() if topic_id in topic_ids)
        require_section_unlocked(concept, section_title, mastered)
    else:
        for earlier in ids[:ids.index(topic_id)]:
            if earlier not in mastered:
                title = db.scalar(select(m.Topic.title).where(m.Topic.id == earlier))
                raise HTTPException(409, f"Pass the {title} topic quiz to unlock this stop.")
