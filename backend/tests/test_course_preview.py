import asyncio
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, Request, Response
from google.genai.types import FinishReason
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import models as m
from app.api.routes import catalog
from app.core.config import settings
from app.services import course_preview
from app.services.course_preview import reserve_guest_question


@pytest.fixture
def course_ids(db_factory):
    with db_factory() as db:
        provider = m.Provider(id="preview", slug="preview", name="Cloud Provider")
        category = m.CredentialCategory(provider_id=provider.id, area="Cloud", level="Beginner", position=0)
        db.add_all([provider, category])
        db.flush()
        credential = m.Credential(category_id=category.id, code="PREVIEW-1", name="Opening Lessons", status="current", position=0)
        db.add(credential)
        db.flush()

        for id, published, linked in [("first", True, True), ("second", True, True), ("draft", False, True), ("unlinked", True, False)]:
            path = m.CertificationPath(id=id, slug=id, provider_id=provider.id, name=id, level="Beginner",
                                       description="Course preview", estimated_hours=1, is_published=published)
            if linked:
                path.credential_links.append(m.PathCredential(credential_id=credential.id, position=0))
            db.add(path)
            for position in range(2):
                topic = m.Topic(id=f"{id}-{position}", slug=f"{id}-{position}", title=f"{id} topic {position}",
                                duration_minutes=5, summary="Shared summary", example="An example", simple_explanation="Plain",
                                simple_example="Sample", content_html=f"<p>{id} lesson {position}</p>")
                path.topics.append(m.PathTopic(topic=topic, position=position, lesson_title="Fundamentals",
                                              concept_title="Cloud Concepts / Cloud Computing"))
        db.commit()


def guest(address="198.51.100.4"):
    return Request({"type": "http", "client": (address, 1234)})


def test_preview_returns_only_the_published_opening_lesson(db_factory, course_ids):
    with db_factory() as db:
        preview = catalog.public_course_preview("first", guest(), Response(), db)
        assert preview["lesson"]["content_html"] == "<p>first lesson 0</p>"
        assert preview["credentials"] == [{"name": "Opening Lessons", "code": "PREVIEW-1"}]
        assert preview["lesson"]["section"] == "Cloud Computing"
        assert preview["lesson"]["section_topic_count"] == 2
        assert "topics" not in preview and "questions" not in preview["lesson"]
        for path_id in ["draft", "unlinked"]:
            with pytest.raises(HTTPException) as hidden:
                catalog.public_course_preview(path_id, guest(), Response(), db)
            assert hidden.value.status_code == 404
        db.get(m.Topic, "first-0").content_status = "draft"
        assert catalog.public_course_preview("first", guest(), Response(), db)["lesson"] is None


def test_two_guest_questions_are_shared_across_courses_and_requests(db_factory, course_ids, monkeypatch):
    calls = []

    async def answer(topic, question):
        calls.append((topic.id, question))
        return "A grounded answer."

    monkeypatch.setattr(catalog, "answer_guest_question", answer)
    monkeypatch.setattr(settings, "public_writes_enabled", True)
    monkeypatch.setattr(settings, "ai_generation_enabled", True)
    monkeypatch.setattr(settings, "google_api_key", "test-key")
    payload = catalog.GuestPreviewQuestion(question="What is this lesson about?")
    for course, address, remaining in [("first", "2001:db8:1::1", 1), ("second", "2001:db8:1::2", 0)]:
        with db_factory() as db:
            result = asyncio.run(catalog.ask_public_course_preview(course, payload, guest(address), Response(), db))
            assert result == {"answer": "A grounded answer.", "remaining": remaining}
    with db_factory() as db:
        assert catalog.public_course_preview("first", guest("2001:db8:1::3"), Response(), db)["ai_remaining"] == 0
        assert catalog.public_course_preview("first", guest(), Response(), db)["ai_remaining"] == 2
        with pytest.raises(HTTPException) as exhausted:
            asyncio.run(catalog.ask_public_course_preview("first", payload, guest("2001:db8:1::3"), Response(), db))
        assert exhausted.value.status_code == 429
        assert exhausted.value.detail["code"] == "guest_preview_limit_reached"
    assert [topic_id for topic_id, _ in calls] == ["first-0", "second-0"]


def test_failed_answers_leave_the_attempt_available_for_retry(db_factory, course_ids, monkeypatch):
    outcomes = iter([False, True, False, True])

    async def answer(topic, question):
        if not next(outcomes):
            raise HTTPException(502, "Provider returned an incomplete answer.")
        return "A grounded answer."

    monkeypatch.setattr(catalog, "answer_guest_question", answer)
    monkeypatch.setattr(catalog, "preview_ai_available", lambda: True)
    payload = catalog.GuestPreviewQuestion(question="What does cloud computing mean?")
    with db_factory() as db:
        def ask():
            return asyncio.run(catalog.ask_public_course_preview("first", payload, guest(), Response(), db))

        for before in [2, 1]:
            with pytest.raises(HTTPException) as failure:
                ask()
            assert failure.value.status_code == 502
            assert catalog.public_course_preview("first", guest(), Response(), db)["ai_remaining"] == before
            assert ask()["remaining"] == before - 1


def test_guest_tutor_sends_the_published_lesson_and_requires_a_complete_answer(monkeypatch):
    question = "Explain this concept in simple English."
    topic = SimpleNamespace(
        title="Cloud computing", summary="Lesson overview", example="An example",
        simple_explanation="Plain", simple_example="Sample",
        content_html=(
            "<h2>Cloud services</h2><p>Rent computing power over the internet.</p>"
            '<img src="data:image/png;base64,IMAGEDATA" alt="Server diagram">'
            "<script>SKIPME</script>"
        ),
    )
    finish_reasons = iter([FinishReason.STOP, FinishReason.MAX_TOKENS])

    class FakeTutor:
        models = None

        async def __aenter__(self):
            self.models = self
            return self

        async def __aexit__(self, *_):
            pass

        async def generate_content(self, *, model, contents, config):
            assert contents == question
            assert "Rent computing power over the internet." in config.system_instruction
            assert "Server diagram" in config.system_instruction
            assert "IMAGEDATA" not in config.system_instruction and "SKIPME" not in config.system_instruction
            return SimpleNamespace(text="An online service rents you computing power.",
                                   candidates=[SimpleNamespace(finish_reason=next(finish_reasons))])

    monkeypatch.setattr(course_preview.genai, "Client", lambda **_: SimpleNamespace(aio=FakeTutor()))
    assert asyncio.run(course_preview.answer_guest_question(topic, question)) == "An online service rents you computing power."
    with pytest.raises(HTTPException) as failure:
        asyncio.run(course_preview.answer_guest_question(topic, question))
    assert failure.value.status_code == 502


def test_concurrent_guest_requests_cannot_reserve_more_than_two_questions(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'guest-limit.db'}")
    m.GuestPreviewUsage.__table__.create(engine)

    def reserve(_):
        with Session(engine) as db:
            try:
                return reserve_guest_question(db, "network")
            except HTTPException as error:
                assert error.status_code == 429
                return None

    try:
        with ThreadPoolExecutor(max_workers=8) as pool:
            remaining = list(pool.map(reserve, range(8)))
        assert sorted(value for value in remaining if value is not None) == [0, 1]
    finally:
        engine.dispose()
