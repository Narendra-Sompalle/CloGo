from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import event

from app import models as m
from app.api.routes.practice_tests import (
    get_exam_question_bank,
    list_exams,
    start_practice_test,
    submit_practice_test,
)
from app.schemas.practice_tests import (
    PracticeTestStartRequest,
    PracticeTestSubmitRequest,
)
from conftest import grant_test_premium


def seed_practice_bank(db_factory):
    with db_factory() as db:
        provider = m.Provider(id="aws", slug="aws", name="AWS")
        path = m.CertificationPath(
            id="aws-learning",
            provider_id="aws",
            slug="aws-learning",
            name="AWS learning path",
            level="beginner",
            description="Test path",
            estimated_hours=3,
        )
        learner = m.Learner(display_name="Practice test learner")
        topics = [
            m.Topic(
                id=f"practice-topic-{index}",
                slug=f"practice-topic-{index}",
                title=f"Practice topic {index}",
                duration_minutes=10,
                summary="Test topic",
                example="Example",
                simple_explanation="Explanation",
                simple_example="Example",
            )
            for index in range(2)
        ]
        exam = m.CertificationExam(
            provider_id="aws",
            exam_code="SYNTH-TEST-001",
            name="[Synthetic demo] Test exam",
            level="Demo",
            availability="available",
        )
        db.add_all([provider, path, learner, *topics, exam])
        db.flush()
        db.add(
            m.LearnerPath(
                learner_id=learner.id, path_id=path.id, is_active=True
            )
        )
        db.add_all(
            [
                m.PathTopic(path_id=path.id, topic_id=topic.id, position=index)
                for index, topic in enumerate(topics)
            ]
        )
        db.add(
            m.TopicProgress(
                learner_id=learner.id,
                path_id=path.id,
                topic_id=topics[0].id,
                status="mastered",
            )
        )
        question_set = m.ExamQuestionSet(
            exam_id=exam.id, version=1, status="published", source="synthetic"
        )
        db.add(question_set)
        db.flush()
        questions = []
        for topic in topics:
            for index in range(10):
                question = m.ExamQuestion(
                    question_set_id=question_set.id,
                    topic_id=topic.id,
                    position=len(questions),
                    prompt=f"Question {len(questions)} for {topic.id}?",
                    explanation="Synthetic test explanation.",
                    concept=topic.title,
                    difficulty="medium",
                )
                db.add(question)
                db.flush()
                correct_id = uuid4()
                wrong_id = uuid4()
                db.add_all(
                    [
                        m.ExamQuestionOption(
                            id=correct_id,
                            question_id=question.id,
                            option_text="Correct option",
                            position=0,
                            is_correct=True,
                        ),
                        m.ExamQuestionOption(
                            id=wrong_id,
                            question_id=question.id,
                            option_text="Wrong option",
                            position=1,
                            is_correct=False,
                        ),
                    ]
                )
                questions.append((question.id, correct_id, wrong_id, topic.id))
        db.commit()
        return learner.id, path.id, exam.id, question_set.id, questions


def test_exam_question_bank_batches_options_and_counts_without_loading_all_questions(db_factory):
    _, _, exam_id, _, questions = seed_practice_bank(db_factory)
    with db_factory() as db:
        statements = []

        def record(_conn, _cursor, statement, _parameters, _context, _many):
            statements.append(statement)

        event.listen(db.bind, 'before_cursor_execute', record)
        try:
            page = get_exam_question_bank(exam_id, limit=5, offset=5, db=db)
        finally:
            event.remove(db.bind, 'before_cursor_execute', record)

    assert page['pagination']['total'] == 20
    assert [item['id'] for item in page['items']] == [row[0] for row in questions[5:10]]
    assert [[option['position'] for option in item['options']] for item in page['items']] == [[0, 1]] * 5
    assert all('is_correct' not in option for item in page['items'] for option in item['options'])
    assert len(statements) == 5


def test_exam_catalog_and_exam_mode_start_hide_correct_answers(db_factory):
    learner_id, _path_id, exam_id, question_set_id, _questions = seed_practice_bank(
        db_factory
    )
    with db_factory() as db:
        exams = list_exams(None, db)
        response = start_practice_test(
            learner_id,
            PracticeTestStartRequest(
                mode="exam", exam_id=exam_id, question_count=5
            ),
            db,
        )
    assert any(
        exam["id"] == exam_id
        and exam["provider_id"] == "aws"
        and exam["exam_code"] == "SYNTH-TEST-001"
        for exam in exams
    )
    assert response.mode == "exam"
    assert response.status == "in_progress"
    assert response.question_set_id == question_set_id
    assert response.total_questions == 5
    assert len(response.questions) == 5
    assert all(
        len(question.options) == 2
        and all(not hasattr(option, "is_correct") for option in question.options)
        for question in response.questions
    )


def test_guest_attempt_is_limited_and_owned_by_the_starting_browser(db_factory, monkeypatch):
    from fastapi.testclient import TestClient
    from app.core.config import settings
    from app.database.session import get_db
    from app.main import create_app

    _, _, exam_id, _, questions = seed_practice_bank(db_factory)
    monkeypatch.setattr(settings, "public_writes_enabled", True)
    app = create_app()

    def test_db():
        with db_factory() as db:
            yield db

    app.dependency_overrides[get_db] = test_db
    args = {"base_url": "http://localhost:5173", "headers": {"Origin": "http://localhost:5173"},
            "client": ("198.51.100.3", 50000)}
    browser = TestClient(app, **args)
    other_browser = TestClient(app, **args)
    prefix = "/api/v1/public/practice"
    assert browser.get(f"{prefix}/availability").json() == {"available": True}
    started = browser.post(f"{prefix}/{exam_id}/start")
    assert started.status_code == 201
    attempt = started.json()
    assert len(attempt["questions"]) == len(questions)
    assert "is_correct" not in attempt["questions"][0]["options"][0]

    first = attempt["questions"][0]
    payload = {"answers": [{"question_id": first["id"], "selected_option_id": first["options"][0]["id"]}]}
    checkpoint = f"{prefix}/{attempt['id']}/checkpoint"
    submit = f"{prefix}/{attempt['id']}/submit"
    assert browser.put(checkpoint, json=payload).json() == {"accepting_answers": True}
    assert other_browser.post(submit, json=payload).status_code == 404
    result = browser.post(submit, json=payload).json()
    assert result["score"] == 1 and result["answers"] == []
    assert browser.post(submit, json=payload).json() == result

    assert other_browser.get(f"{prefix}/availability").json() == {"available": False}
    denied = other_browser.post(f"{prefix}/{exam_id}/start")
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "guest_practice_limit"
    with db_factory() as db:
        assert db.get(m.PracticeTestAttempt, UUID(attempt["id"])).learner_id is None


def test_learning_mode_uses_only_mastered_topics_and_submit_is_idempotent(db_factory):
    learner_id, path_id, _exam_id, question_set_id, bank_questions = seed_practice_bank(
        db_factory
    )
    with db_factory() as db:
        grant_test_premium(db, db.get(m.Learner, learner_id))
        started = start_practice_test(
            learner_id,
            PracticeTestStartRequest(
                mode="learning", learning_path_id=path_id, question_count=10
            ),
            db,
        )
        topic_by_question = {
            question_id: topic_id
            for question_id, _correct_id, _wrong_id, topic_id in bank_questions
        }
        assert all(
            topic_by_question[question.id] == "practice-topic-0"
            for question in started.questions
        )
        selected_answers = []
        for question in started.questions:
            correct_id = next(
                correct
                for question_id, correct, _wrong, _topic in bank_questions
                if question_id == question.id
            )
            selected_answers.append(
                {"question_id": question.id, "selected_option_id": correct_id}
            )
        payload = PracticeTestSubmitRequest(answers=selected_answers)
        result = submit_practice_test(
            started.id, payload, learner_id, db
        )
        repeated = submit_practice_test(
            started.id, payload, None, db
        )
    assert result.mode == "learning"
    assert result.status == "completed"
    assert result.score == 10
    assert result.total_questions == 10
    assert result.completed_at is not None
    assert len(result.answers) == 10
    assert all(answer.is_correct for answer in result.answers)
    assert repeated.model_dump() == result.model_dump()


def test_practice_test_validates_learner_questions_and_options(db_factory):
    learner_id, _path_id, exam_id, _set_id, bank_questions = seed_practice_bank(
        db_factory
    )
    with db_factory() as db:
        with pytest.raises(HTTPException) as unknown_learner:
            start_practice_test(
                uuid4(),
                PracticeTestStartRequest(
                    mode="exam", exam_id=exam_id, question_count=1
                ),
                db,
            )
        assert unknown_learner.value.status_code == 404

        with pytest.raises(HTTPException) as not_mastered:
            start_practice_test(
                learner_id,
                PracticeTestStartRequest(
                    mode="learning", learning_path_id="aws-learning", question_count=11
                ),
                db,
            )
        assert not_mastered.value.status_code == 422

        started = start_practice_test(
            learner_id,
            PracticeTestStartRequest(
                mode="exam", exam_id=exam_id, question_count=1
            ),
            db,
        )
        with pytest.raises(HTTPException) as wrong_owner:
            submit_practice_test(
                started.id,
                PracticeTestSubmitRequest(
                    answers=[
                        {
                            "question_id": started.questions[0].id,
                            "selected_option_id": bank_questions[0][1],
                        }
                    ]
                ),
                uuid4(),
                db,
            )
        assert wrong_owner.value.status_code == 404

        other_question_option = next(
            correct
            for question_id, correct, _wrong, _topic in bank_questions
            if question_id != started.questions[0].id
        )
        with pytest.raises(HTTPException) as wrong_option:
            submit_practice_test(
                started.id,
                PracticeTestSubmitRequest(
                    answers=[
                        {
                            "question_id": started.questions[0].id,
                            "selected_option_id": other_question_option,
                        }
                    ]
                ),
                learner_id,
                db,
            )
        assert wrong_option.value.status_code == 422

        with pytest.raises(HTTPException) as no_exam:
            start_practice_test(
                learner_id,
                PracticeTestStartRequest(
                    mode="exam", exam_id=uuid4(), question_count=1
                ),
                db,
            )
        assert no_exam.value.status_code == 404


def test_practice_api_openapi_routes_and_contracts():
    from app.main import create_app

    paths = create_app().openapi()["paths"]
    assert "/api/v1/exams" in paths
    assert "/api/v1/learners/{learner_id}/practice-tests" in paths
    submit = paths["/api/v1/practice-tests/{attempt_id}/submit"]["post"]
    learner_id = next(
        param for param in submit["parameters"] if param["name"] == "learner_id"
    )
    assert learner_id["required"] is False


def test_removed_readiness_diagnostic_does_not_register_routes_or_models():
    from app.main import create_app
    paths = create_app().openapi()["paths"]
    assert not any('/readiness-checks' in path for path in paths)
    assert not hasattr(m, 'ReadinessAssessment')
    assert '/health/ready' in paths
    assert '/api/v1/learners/{learner_id}/practice-tests' in paths
