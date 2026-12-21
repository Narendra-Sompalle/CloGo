"""Gemini ADK agent for quizzes grounded in published source text."""

import json
import unicodedata
from collections.abc import Callable

from pydantic import ValidationError

from app.core.config import settings
from app.services.ai import generate_structured
from app.schemas.ai import GEMINI_GENERATED_QUIZ_SCHEMA, GeneratedQuiz


class InsufficientSource(Exception):
    """Raised when the published source cannot support a quiz."""


async def generate_from_blog(
    source: str, topic: dict, model_id: str | None = None,
    on_usage: Callable[[int, int], None] | None = None,
) -> GeneratedQuiz:
    if len(source.strip()) < 300:
        raise InsufficientSource("Published blog source is too short for a grounded quiz.")
    instruction = (
        "Create a quiz using ONLY the supplied published Markdown source and topic metadata. "
        "Return JSON matching the schema. Each question must include kind, prompt, explanation, "
        "concept, difficulty, source_excerpt, options, and correct_index. Use no outside knowledge. "
        "For source_excerpt, copy one complete sentence exactly from the supplied source, "
        "including its words and punctuation. Do not paraphrase, shorten, or add quotation marks."
    )
    prompt = json.dumps(
        {"topic": topic, "published_source_markdown": source}, ensure_ascii=False
    )
    result = await generate_structured(
        name="cloudpath_grounded_quiz", model=model_id or settings.gemini_model_id,
        instruction=instruction, prompt=prompt, schema=GEMINI_GENERATED_QUIZ_SCHEMA,
        output_key="quiz", user_id="anonymous-run", session_id="run", on_usage=on_usage,
    )
    if not result:
        raise ValueError("Gemini did not return a quiz.")

    try:
        parsed = GeneratedQuiz.model_validate_json(result)
        normalized_source = " ".join(
            unicodedata.normalize("NFKC", source).split()
        )
        for question in parsed.questions:
            normalized_excerpt = " ".join(
                unicodedata.normalize("NFKC", question.source_excerpt).split()
            )
            if normalized_excerpt not in normalized_source:
                raise ValueError(
                    "source excerpt is not present verbatim in the supplied blog: "
                    f"{question.source_excerpt[:160]!r}"
                )
        return parsed
    except (ValidationError, ValueError) as exc:
        raise ValueError(f"Gemini output failed grounded quiz validation: {exc}") from exc
