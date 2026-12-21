"""FastAPI application factory."""

import asyncio
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api.middleware import register_api_middleware
from app.api.router import EdgeFastAPI, include_full_api
from app.core.config import settings
from app.core.logging import configure_logging

configure_logging(settings.log_level)


@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.database.session import SessionLocal, dispose_engine

    tasks = []
    if settings.background_jobs_enabled and settings.public_writes_enabled:
        from app.services.challenge_expiry import run_expiry_worker
        from app.services.exam_dumps import run_guest_dump_delivery
        from app.services.exam_sessions import run_exam_expiry_worker

        tasks = [
            asyncio.create_task(run_expiry_worker(SessionLocal)),
            asyncio.create_task(_run_reward_expiry_worker()),
            asyncio.create_task(run_exam_expiry_worker(SessionLocal)),
            asyncio.create_task(run_guest_dump_delivery(SessionLocal)),
        ]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            with suppress(asyncio.CancelledError):
                await task
        dispose_engine()


def create_app() -> FastAPI:
    edge = settings.runtime_profile == "edge"
    application_type = EdgeFastAPI if edge else FastAPI
    application = application_type(
        title="CloGo API",
        version="1.0.0",
        description="Learning catalog, authenticated learner data, quizzes, exams, and quiz generation.",
        lifespan=None if edge else lifespan,
    )
    if not edge:
        from slowapi import Limiter
        from slowapi.util import get_remote_address

        application.state.limiter = Limiter(
            key_func=get_remote_address, default_limits=[settings.rate_limit],
            storage_uri=settings.rate_limit_storage_uri,
        )
    register_api_middleware(application)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    if settings.storage_provider == "local":
        Path(settings.storage_local_dir).mkdir(parents=True, exist_ok=True)
        application.mount(
            "/media",
            StaticFiles(directory=settings.storage_local_dir),
            name="media",
        )

    if edge:
        application.prepare_routes()
    else:
        include_full_api(application)
    if settings.web_dist_dir:
        _serve_web_application(application, Path(settings.web_dist_dir))
    return application


def _serve_web_application(application: FastAPI, directory: Path) -> None:
    root = directory.resolve()
    index = root / "index.html"
    if not index.is_file():
        raise ValueError("WEB_DIST_DIR must contain the built frontend's index.html.")

    @application.api_route("/{path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    def web_page(path: str):
        if path.partition("/")[0] in {"api", "health", "media"}:
            raise HTTPException(404, "Not found")
        target = (root / path).resolve()
        if not target.is_relative_to(root):
            raise HTTPException(404, "Not found")
        if target.is_file() and target != index:
            return FileResponse(target)
        if Path(path).suffix and target != index:
            raise HTTPException(404, "Not found")
        return FileResponse(index, headers={"Cache-Control": "no-cache"})


async def _run_reward_expiry_worker():
    import logging
    logger = logging.getLogger(__name__)
    while True:
        try:
            await asyncio.to_thread(_sweep_reward_expiry)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception('Voucher expiry sweep failed; retrying shortly')
        await asyncio.sleep(60)


def _sweep_reward_expiry():
    from app.database.session import SessionLocal
    from app.services.level_rewards import apply_due_expiries_and_reminders
    from app.services.subscriptions import expire_due_subscriptions

    with SessionLocal() as db:
        apply_due_expiries_and_reminders(db)
        expire_due_subscriptions(db)
        db.commit()


app = create_app()
