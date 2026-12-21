"""Select the local Gemini runtime and provide its transport."""

import asyncio
import json
import os
from collections.abc import AsyncIterator
from contextlib import aclosing
from dataclasses import dataclass
from importlib.util import find_spec
from urllib.parse import quote

import httpx

from app.config import settings


def ai_runtime() -> str:
    if settings.ai_runtime != "auto":
        return settings.ai_runtime
    try:
        return "adk" if find_spec("google.adk") is not None else "rest"
    except (ImportError, ValueError):
        return "rest"


class GeminiError(Exception):
    def __init__(self, code: int):
        super().__init__(f"Gemini returned HTTP {code}")
        self.code = code


@dataclass
class GeminiChunk:
    text: str
    input_tokens: int = 0
    output_tokens: int = 0
    truncated: bool = False


def message(text: str, role: str = "user") -> dict:
    return {"role": role, "parts": [{"text": text}]}


def _url(model: str, operation: str) -> str:
    name = quote(model.removeprefix("models/"), safe="")
    return f"https://generativelanguage.googleapis.com/v1beta/models/{name}:{operation}"


def _check_status(response: httpx.Response) -> None:
    if not response.is_success:
        raise GeminiError(response.status_code)


def _sdk_config(config: dict):
    from google.genai import types

    names = {"systemInstruction": "system_instruction", "temperature": "temperature",
             "maxOutputTokens": "max_output_tokens"}
    return types.GenerateContentConfig(**{names[key]: value for key, value in config.items()})


def _sdk_contents(contents: str | list[dict]):
    from google.genai import types

    if isinstance(contents, str):
        return contents
    return [
        types.Content(role=item["role"], parts=[types.Part(**part) for part in item["parts"]])
        for item in contents
    ]


def _rest_chunk(payload: dict) -> GeminiChunk:
    candidates = payload.get("candidates") or []
    candidate = candidates[0] if candidates else {}
    usage = payload.get("usageMetadata") or {}
    return GeminiChunk(
        "".join(part.get("text", "") for part in candidate.get("content", {}).get("parts", [])
                if not part.get("thought")),
        usage.get("promptTokenCount") or 0,
        usage.get("candidatesTokenCount") or 0,
        candidate.get("finishReason") == "MAX_TOKENS",
    )


def _sdk_chunk(response) -> GeminiChunk:
    usage = getattr(response, "usage_metadata", None)
    return GeminiChunk(
        response.text or "",
        getattr(usage, "prompt_token_count", 0) or 0,
        getattr(usage, "candidates_token_count", 0) or 0,
        any("MAX_TOKENS" in str(getattr(candidate, "finish_reason", ""))
            for candidate in getattr(response, "candidates", None) or []),
    )


def _rest_body(contents: str | list[dict], config: dict) -> dict:
    body = {"contents": [message(contents)] if isinstance(contents, str) else contents}
    if generation := {key: value for key, value in config.items() if key != "systemInstruction"}:
        body["generationConfig"] = generation
    if instruction := config.get("systemInstruction"):
        body["systemInstruction"] = {"parts": [{"text": instruction}]}
    return body


def provider_errors() -> tuple[type[Exception], ...]:
    supported = (GeminiError, httpx.RequestError, TimeoutError)
    if ai_runtime() == "adk":
        from google.genai.errors import APIError

        return (*supported, APIError)
    return supported


class GeminiClient:
    """Use REST or the Gemini SDK for calls that do not need an ADK agent."""

    def __init__(self, *, single_attempt: bool = False):
        self.sdk = None
        if ai_runtime() == "rest":
            self.http = httpx.AsyncClient(
                timeout=settings.ai_timeout_seconds,
                headers={"x-goog-api-key": settings.google_api_key or ""},
            )
        else:
            from google import genai

            options = {}
            if single_attempt:
                from google.genai import types

                options["http_options"] = types.HttpOptions(
                    retry_options=types.HttpRetryOptions(attempts=1)
                )
            self.sdk = genai.Client(api_key=settings.google_api_key, **options).aio

    async def aclose(self) -> None:
        if self.sdk is None:
            await self.http.aclose()
        else:
            await self.sdk.aclose()

    async def count_tokens(self, model: str, contents: str | list[dict]) -> int:
        if self.sdk is not None:
            response = await self.sdk.models.count_tokens(model=model, contents=_sdk_contents(contents))
            return response.total_tokens or 0
        response = await self.http.post(_url(model, "countTokens"), json=_rest_body(contents, {}))
        _check_status(response)
        return response.json().get("totalTokens") or 0

    async def generate(self, model: str, contents: str | list[dict], config: dict) -> GeminiChunk:
        if self.sdk is not None:
            response = await self.sdk.models.generate_content(
                model=model, contents=_sdk_contents(contents), config=_sdk_config(config),
            )
            return _sdk_chunk(response)
        response = await self.http.post(_url(model, "generateContent"), json=_rest_body(contents, config))
        _check_status(response)
        return _rest_chunk(response.json())

    async def stream(self, model: str, contents: str | list[dict], config: dict) -> AsyncIterator[GeminiChunk]:
        if self.sdk is not None:
            stream = await self.sdk.models.generate_content_stream(
                model=model, contents=_sdk_contents(contents), config=_sdk_config(config),
            )
            try:
                async for response in stream:
                    yield _sdk_chunk(response)
            finally:
                if close := getattr(stream, "aclose", None):
                    await close()
            return

        async with self.http.stream(
            "POST", _url(model, "streamGenerateContent"), params={"alt": "sse"},
            json=_rest_body(contents, config),
        ) as response:
            _check_status(response)
            data = []
            async for line in response.aiter_lines():
                if line.startswith("data:"):
                    data.append(line[5:].removeprefix(" "))
                elif not line and data:
                    yield _rest_chunk(json.loads("\n".join(data)))
                    data.clear()
            if data:
                yield _rest_chunk(json.loads("\n".join(data)))


async def generate_structured(
    *, name, model, instruction, prompt, schema, output_key, user_id, session_id,
    streaming=False, on_delta=None, on_usage=None,
) -> str | None:
    if not settings.google_api_key:
        raise RuntimeError("Set GEMINI_API_KEY to enable Gemini generation.")
    async with asyncio.timeout(settings.ai_timeout_seconds):
        if ai_runtime() == "adk":
            return await _run_adk(
                name, model, instruction, prompt, schema, output_key,
                user_id, session_id, streaming, on_delta, on_usage,
            )

        config = {"systemInstruction": instruction, "responseMimeType": "application/json",
                  "responseJsonSchema": schema}
        async with aclosing(GeminiClient()) as client:
            if not streaming:
                chunk = await client.generate(model, prompt, config)
                if on_usage:
                    on_usage(chunk.input_tokens, chunk.output_tokens)
                return chunk.text

            parts = []
            async with aclosing(client.stream(model, prompt, config)) as stream:
                async for chunk in stream:
                    if chunk.text:
                        parts.append(chunk.text)
                        if on_delta:
                            on_delta(chunk.text)
            return "".join(parts)


async def _run_adk(
    name, model, instruction, prompt, schema, output_key, user_id, session_id,
    streaming, on_delta, on_usage,
):
    os.environ["GOOGLE_API_KEY"] = settings.google_api_key
    os.environ["GOOGLE_GENAI_USE_VERTEXAI"] = "false"

    from google.adk.agents import LlmAgent
    from google.adk.runners import Runner
    from google.adk.sessions import InMemorySessionService
    from google.genai import types

    options = {}
    if streaming:
        from google.adk.agents.run_config import RunConfig, StreamingMode

        options["run_config"] = RunConfig(streaming_mode=StreamingMode.SSE)
    agent = LlmAgent(
        name=name, model=model, instruction=instruction, output_schema=schema, output_key=output_key,
    )
    sessions = InMemorySessionService()
    await sessions.create_session(app_name="cloudpath", user_id=user_id, session_id=session_id)
    runner = Runner(agent=agent, app_name="cloudpath", session_service=sessions)
    result = None
    async for event in runner.run_async(
        user_id=user_id, session_id=session_id,
        new_message=types.Content(role="user", parts=[types.Part(text=prompt)]),
        **options,
    ):
        if on_usage and (usage := getattr(event, "usage_metadata", None)) is not None:
            on_usage(getattr(usage, "prompt_token_count", 0) or 0,
                     getattr(usage, "candidates_token_count", 0) or 0)
        if event.content:
            text = "".join(part.text or "" for part in event.content.parts)
            if streaming and on_delta and event.partial:
                on_delta(text)
            if event.is_final_response():
                result = text
    return result
