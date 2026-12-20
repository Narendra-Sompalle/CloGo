import logging
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from itertools import islice, zip_longest
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session
from app import models as m
from app.services.course_concepts import course_concepts, path_memberships
from app.services.topic_access import (
    mastered_topic_ids, read_topic_ids, require_concept_unlocked, require_section_unlocked, require_topic_unlocked,
)
from app.services.subscriptions import premium_expiry, require_premium
from app.core.config import settings
from app.database.session import get_db
from app.schemas import AttemptIn, QuizDetail, QuizOut
from app.schemas.quizzes import MAX_QUIZ_ANSWERS
from app.api.dependencies import (
    learner_or_404, page, require_cookie_owned_learner_request, write_enabled,
)
from app.schemas.responses import QuizAttemptHistoryResponse, QuizAttemptResponse

router = APIRouter()
logger = logging.getLogger(__name__)


@router.get("/api/v1/quizzes", response_model=list[QuizOut], tags=["quizzes"])
def quizzes(
    topic_id: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    q = select(m.Quiz).where(m.Quiz.status == "published")
    if topic_id:
        q = q.where(m.Quiz.topic_id == topic_id)
    rows = db.scalars(page(q.order_by(m.Quiz.created_at.desc()), limit, offset)).all()
    return [
        {
            "id": quiz.id,
            "topic_id": quiz.topic_id,
            "title": quiz.title,
            "status": quiz.status,
            "version": quiz.version,
            "pass_percent": settings.pass_percent,
        }
        for quiz in rows
    ]


@router.get("/api/v1/quizzes/{quiz_id}", response_model=QuizDetail, tags=["quizzes"])
def quiz_detail(quiz_id: uuid.UUID, db: Session = Depends(get_db)):
    quiz = db.get(m.Quiz, quiz_id)
    if not quiz or quiz.status != "published":
        raise HTTPException(404, "Quiz not found")
    qs = db.scalars(
        select(m.Question)
        .where(m.Question.quiz_id == quiz_id, m.Question.status == "published")
        .order_by(m.Question.position)
    ).all()
    return _quiz_detail(db, quiz, qs)


def _options_by_question(db, questions):
    options = defaultdict(list)
    if questions:
        for option in db.scalars(
            select(m.QuestionOption).where(m.QuestionOption.question_id.in_([question.id for question in questions]))
            .order_by(m.QuestionOption.question_id, m.QuestionOption.position)
        ):
            options[option.question_id].append(option)
    return options


def _quiz_detail(db, quiz, questions, title=None):
    options = _options_by_question(db, questions)
    return {
        "id": quiz.id,
        "topic_id": quiz.topic_id,
        "title": title or quiz.title,
        "status": quiz.status,
        "version": quiz.version,
        "pass_percent": settings.pass_percent,
        "questions": [
            {
                "id": q.id,
                "kind": q.kind,
                "prompt": q.prompt,
                "concept": q.concept,
                "position": q.position,
                "options": options[q.id],
            }
            for q in questions
        ],
    }


def _concept_quiz(db, learner_id, path_id, concept_id, memberships, section_title=None):
    concepts = course_concepts(memberships)
    concept = next((item for item in concepts if item.id == concept_id), None)
    path = db.get(m.CertificationPath, path_id)
    if concept is None or path is None or not path.is_published:
        raise HTTPException(404, "Concept not found in this course")
    if section_title is None and len(concept.sections) == 1:
        section_title = next(iter(concept.sections))
    if section_title not in concept.sections:
        raise HTTPException(404, "Open a concept card to take its quiz.")
    topic_ids = concept.sections[section_title]
    mastered_topic_set = mastered_topic_ids(db, learner_id, path_id)
    require_concept_unlocked(concepts, concept, mastered_topic_set)
    require_section_unlocked(concept, section_title, mastered_topic_set)
    read = read_topic_ids(db, learner_id, path_id) | mastered_topic_set
    if not set(topic_ids) <= read:
        raise HTTPException(409, "Mark each topic as read before taking this concept quiz.")

    banks = {}
    for quiz, question in db.execute(
        select(m.Quiz, m.Question).join(m.Question, m.Question.quiz_id == m.Quiz.id)
        .where(m.Quiz.topic_id.in_(topic_ids), m.Quiz.status == "published", m.Question.status == "published")
        .order_by(m.Quiz.created_at.desc(), m.Quiz.id, m.Question.position, m.Question.id)
    ):
        chosen, questions = banks.setdefault(quiz.topic_id, (quiz, []))
        if chosen.id == quiz.id:
            questions.append(question)
    ordered = [banks[topic_id] for topic_id in topic_ids if topic_id in banks]
    if not ordered:
        raise HTTPException(404, "No published questions are available for this concept yet.")
    # Round-robin keeps each topic represented when the quiz reaches the answer limit.
    questions = (question for batch in zip_longest(*(items for _, items in ordered))
                 for question in batch if question is not None)
    completes_group = bool(set(concept.topic_ids) - mastered_topic_set) and (
        set(concept.topic_ids) <= mastered_topic_set | set(topic_ids)
    )
    return concept, section_title, ordered[0][0], list(islice(questions, MAX_QUIZ_ANSWERS)), completes_group


@router.get("/api/v1/learners/{learner_id}/courses/{path_id}/concepts/{concept_id}/quiz",
            response_model=QuizDetail, tags=["quizzes"],
            dependencies=[Depends(require_cookie_owned_learner_request)])
def concept_quiz_detail(learner_id: uuid.UUID, path_id: str, concept_id: str, db: Session = Depends(get_db),
                        section_title: str | None = None):
    concept, section, quiz, questions, _ = _concept_quiz(
        db, learner_id, path_id, concept_id, path_memberships(db, path_id), section_title
    )
    return _quiz_detail(db, quiz, questions, section or concept.title)


@router.post("/api/v1/quizzes/{quiz_id}/attempts", tags=["quizzes"], status_code=201,
             response_model=QuizAttemptResponse,
             dependencies=[Depends(require_cookie_owned_learner_request)])
def submit_attempt(
    quiz_id: uuid.UUID,
    learner_id: uuid.UUID,
    payload: AttemptIn,
    db: Session = Depends(get_db),
):
    write_enabled()
    learner_or_404(db, learner_id)
    quiz = db.get(m.Quiz, quiz_id)
    if not quiz or quiz.status != "published":
        raise HTTPException(404, "Quiz not found")
    if payload.concept_id and (not payload.path_id or payload.attempt_id):
        raise HTTPException(422, "Start the concept quiz from its course.")
    if payload.section_title is not None and not payload.concept_id:
        raise HTTPException(422, "Start the concept quiz from its course.")
    resume = db.get(m.LearnerResume, learner_id) if not payload.concept_id else None
    if payload.attempt_id is not None:
        if resume is None or resume.attempt_id != payload.attempt_id or resume.quiz_id != quiz_id:
            raise HTTPException(404, "Quiz attempt not found")
        if resume.state != "in_progress":
            raise HTTPException(409, "This quiz attempt is no longer active")
    path_id = payload.path_id or (resume.path_id if resume and resume.quiz_id == quiz_id else None) or db.scalar(
        select(m.LearnerPath.path_id)
        .join(m.PathTopic, m.PathTopic.path_id == m.LearnerPath.path_id)
        .where(
            m.LearnerPath.learner_id == learner_id,
            m.LearnerPath.is_active.is_(True),
            m.PathTopic.topic_id == quiz.topic_id,
        )
    )
    memberships = path_memberships(db, path_id) if path_id else []
    concept = None
    section_title = None
    completes_group = False
    if payload.concept_id:
        db.execute(select(m.Learner.id).where(m.Learner.id == learner_id).with_for_update())
        concept, section_title, anchor_quiz, questions, completes_group = _concept_quiz(
            db, learner_id, path_id, payload.concept_id, memberships, payload.section_title
        )
        if anchor_quiz.id != quiz_id:
            raise HTTPException(409, "The quiz has changed. Reopen the concept quiz.")
    else:
        if path_id:
            if not any(link.topic_id == quiz.topic_id for link in memberships):
                raise HTTPException(422, "The quiz topic does not belong to the supplied path")
            if course_concepts(memberships):
                raise HTTPException(409, "Take the concept quiz from the course roadmap.")
            require_topic_unlocked(db, learner_id, path_id, quiz.topic_id, memberships)
        questions = db.scalars(select(m.Question).where(
            m.Question.quiz_id == quiz_id, m.Question.status == "published"
        ).order_by(m.Question.position, m.Question.id)).all()
    if not questions:
        raise HTTPException(422, "This quiz has no published questions")
    supplied = {a.question_id: a.option_id for a in payload.answers}
    if set(supplied) != {q.id for q in questions}:
        raise HTTPException(422, "Submit exactly one answer for each quiz question")
    attempt = m.QuizAttempt(
        id=payload.attempt_id or uuid.uuid4(),
        learner_id=learner_id,
        quiz_id=quiz_id,
        topic_id=quiz.topic_id,
        total_questions=len(questions),
        score=0,
        passed=False,
    )
    db.add(attempt)
    db.flush()
    review = []
    counts = {}
    options = _options_by_question(db, questions)
    for q in questions:
        opts = options[q.id]
        selected = supplied[q.id]
        option = next((o for o in opts if o.id == selected), None)
        if not option:
            raise HTTPException(422, "Option does not belong to its question")
        correct = option.is_correct
        attempt.score += int(correct)
        db.add(
            m.QuizAttemptAnswer(
                attempt_id=attempt.id,
                question_id=q.id,
                selected_option_id=selected,
                is_correct=correct,
            )
        )
        correct_option = next((o for o in opts if o.is_correct), None)
        if correct_option is None:
            raise HTTPException(409, "A question is missing its answer key")
        review.append(
            {
                "question_id": str(q.id),
                "concept": q.concept,
                "correct": correct,
                "selected_option_id": str(selected),
                "correct_option_id": str(correct_option.id),
                "prompt": q.prompt,
                "options": [{"id": str(o.id), "text": o.option_text} for o in opts],
                "explanation": q.explanation,
                "choice_feedback": [
                    {"option_id": str(o.id), "explanation": o.explanation}
                    for o in opts
                ],
            }
        )
        c = counts.setdefault(q.concept, [0, 0])
        c[1] += 1
        c[0] += int(not correct)
    attempt.passed = attempt.score / len(questions) * 100 >= settings.pass_percent
    assessment_title = (section_title or concept.title) if concept else None
    attempt.review_snapshot = {"title": f"{assessment_title} quiz" if assessment_title else quiz.title, "version": quiz.version, "path_id": path_id,
                               "pass_threshold": settings.pass_percent, "questions": review}
    assessed_topics = concept.sections[section_title] if concept else [quiz.topic_id]
    if concept:
        attempt.review_snapshot.update(concept_id=concept.id, section_title=section_title, concept_topic_ids=assessed_topics)
    if path_id:
        enrollment = db.get(m.LearnerPath, (learner_id, path_id))
        if not enrollment:
            enrollment = m.LearnerPath(
                learner_id=learner_id, path_id=path_id,
                last_activity_at=datetime.now(timezone.utc),
            )
            db.add(enrollment)
        else:
            enrollment.last_activity_at = datetime.now(timezone.utc)
        for topic_id in assessed_topics:
            progress = db.get(m.TopicProgress, (learner_id, path_id, topic_id))
            if progress:
                if attempt.passed or progress.status != "mastered":
                    progress.status = "mastered" if attempt.passed else "needs_review"
            else:
                db.add(m.TopicProgress(
                    learner_id=learner_id,
                    path_id=path_id,
                    topic_id=topic_id,
                    status="mastered" if attempt.passed else "needs_review",
                ))
    db.add(
        m.LearningActivity(
            learner_id=learner_id,
            path_id=path_id,
            topic_id=quiz.topic_id,
            event_type="quiz_attempted",
            label=f"{'Mastered' if attempt.passed else 'Reviewed'} {assessment_title or 'topic quiz'}",
        )
    )
    for question_concept, (incorrect, total) in counts.items():
        insight = db.scalar(
            select(m.LearnerTopicInsight).where(
                m.LearnerTopicInsight.learner_id == learner_id,
                m.LearnerTopicInsight.topic_id == quiz.topic_id,
                m.LearnerTopicInsight.concept == question_concept,
            )
        )
        if not insight:
            insight = m.LearnerTopicInsight(
                learner_id=learner_id,
                topic_id=quiz.topic_id,
                concept=question_concept,
                incorrect_count=0,
                total_count=0,
                mastery_score=0,
            )
            db.add(insight)
        insight.incorrect_count += incorrect
        insight.total_count += total
        insight.mastery_score = round(
            100 * (insight.total_count - insight.incorrect_count) / insight.total_count,
            2,
        )
        insight.last_assessed_at = datetime.now(timezone.utc)
    if resume is not None and resume.quiz_id == quiz_id and (payload.attempt_id is None or resume.attempt_id == payload.attempt_id):
        resume.attempt_id = attempt.id
        resume.state = "submitted"
        resume.question_index = len(questions)
        resume.saved_answers = [
            {"question_id": str(qid), "selected_option_id": str(option_id)}
            for qid, option_id in supplied.items()
        ]
    certificate = None
    xp_awarded = 0
    level_reward = None
    if path_id and attempt.passed:
        from app.services.coins import award_section
        from app.services.level_rewards import level_number, reward_view
        from app.services.xp import award_concept
        previous_earned = db.scalar(select(m.CoinWallet.earned).where(
            m.CoinWallet.learner_id == learner_id)) or 0
        if concept:
            xp_awarded = award_concept(db, learner_id, path_id, concept.id) if completes_group else 0
        else:
            xp_awarded = award_section(db, learner_id, path_id, quiz.topic_id)
        target_level = level_number(previous_earned + xp_awarded) if xp_awarded else level_number(previous_earned)
        if xp_awarded and target_level > level_number(previous_earned) and target_level >= 8:
            reward = db.scalar(select(m.LevelReward).where(
                m.LevelReward.learner_id == learner_id,
                m.LevelReward.level == target_level,
                m.LevelReward.outcome == "voucher",
            ))
            if reward:
                # The reward remains unrevealed in the wallet unless the learner
                # scratches it here. The same persisted reward is shown in Profile.
                level_reward = reward_view(reward)
        from app.services.course_completion import complete_course
        # A PDF/storage failure must not discard a successfully graded quiz or
        # its XP. Keep certificate issuance isolated so the attempt can commit.
        try:
            with db.begin_nested():
                certificate = complete_course(db, learner_id, path_id)
        except Exception:
            logger.exception(
                "Course certificate issuance failed after quiz completion",
                extra={"learner_id": str(learner_id), "path_id": path_id},
            )
            certificate = None
    premium = premium_expiry(db, learner_id) is not None
    show_score = bool(concept) or premium or attempt.total_questions > 1
    db.commit()
    return {
        "attempt_id": str(attempt.id),
        "path_id": path_id,
        "score": attempt.score if show_score else None,
        "total": attempt.total_questions,
        "passed": attempt.passed if show_score else None,
        "pass_percent": settings.pass_percent,
        "answers": review if premium else [],
        "review_available": premium,
        "summary_available": show_score,
        "certificate": _completion_summary(certificate),
        "mastered_topic_ids": assessed_topics if attempt.passed and path_id else [],
        "xp_awarded": xp_awarded,
        "level_reward": level_reward,
    }


def _completion_summary(certificate):
    if certificate is None:
        return None
    from app.api.routes.final_exams import _certificate_summary
    return _certificate_summary(certificate)


@router.get("/api/v1/learners/{learner_id}/quiz-attempts", tags=["quizzes"],
            response_model=list[QuizAttemptHistoryResponse],
            dependencies=[Depends(require_cookie_owned_learner_request)])
def attempts(
    learner_id: uuid.UUID,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    learner_or_404(db, learner_id)
    require_premium(db, learner_id)
    return db.scalars(
        page(
            select(m.QuizAttempt)
            .where(m.QuizAttempt.learner_id == learner_id)
            .order_by(m.QuizAttempt.attempted_at.desc()),
            limit,
            offset,
        )
    ).all()
