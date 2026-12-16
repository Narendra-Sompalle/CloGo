"""Quiz attempt input and public quiz response schemas."""

from uuid import UUID

from pydantic import Field, model_validator

from app.schemas.common import ORM, RequestModel

MAX_QUIZ_ANSWERS = 50


class AttemptAnswerIn(RequestModel):
    question_id: UUID
    option_id: UUID


class AttemptIn(RequestModel):
    path_id: str | None = Field(default=None, min_length=1, max_length=100)
    concept_id: str | None = Field(default=None, min_length=1, max_length=64)
    section_title: str | None = None
    attempt_id: UUID | None = None
    answers: list[AttemptAnswerIn] = Field(min_length=1, max_length=MAX_QUIZ_ANSWERS)

    @model_validator(mode="after")
    def ensure_one_answer_per_question(self):
        question_ids = [answer.question_id for answer in self.answers]
        if len(question_ids) != len(set(question_ids)):
            raise ValueError("each question_id may only appear once")
        return self


class OptionOut(ORM):
    id: UUID
    option_text: str
    position: int


class QuestionOut(ORM):
    id: UUID
    kind: str
    prompt: str
    concept: str
    position: int
    options: list[OptionOut]


class QuizOut(ORM):
    id: UUID
    topic_id: str
    title: str
    status: str
    version: int
    pass_percent: int = 70


class QuizDetail(QuizOut):
    questions: list[QuestionOut]
