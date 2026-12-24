"""FastAPI application factory and process entry point."""

import asyncio
import logging
import os
import sys
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from slowapi import Limiter
from slowapi.util import get_remote_address
from sqlalchemy.exc import SQLAlchemyError

from app.api.middleware import register_api_middleware
from app.api.router import api_router
from app.core.config import settings
from app.core.logging import configure_logging
from app.database.session import engine, SessionLocal
from app.services.admin_bootstrap import configure_administrator
from app.services.challenge_expiry import run_expiry_worker
from app.services.exam_sessions import run_exam_expiry_worker
from app.services.exam_dumps import run_guest_dump_delivery
from app.services.level_rewards import apply_due_expiries_and_reminders
from app.services.subscriptions import expire_due_subscriptions

configure_logging(settings.log_level)
logger = logging.getLogger(__name__)


async def _migrate_database() -> None:
    env = os.environ.copy()
    source_dir = str(Path(__file__).resolve().parents[1])
    env["PYTHONPATH"] = os.pathsep.join(filter(None, (source_dir, env.get("PYTHONPATH"))))
    while True:
        process = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "app.database.migrate", env=env,
        )
        try:
            status = await process.wait()
        except asyncio.CancelledError:
            if process.returncode is None:
                with suppress(ProcessLookupError):
                    process.terminate()
                await process.wait()
            raise
        if status == 0:
            logger.info("Database migrations complete")
            return
        logger.warning("Database migration failed with exit status %s. Retrying in 5 seconds.", status)
        await asyncio.sleep(5)


async def _prepare_database(ready: asyncio.Event, configure_admin: bool) -> None:
    if settings.database_auto_migrate:
        await _migrate_database()
    if configure_admin:
        while True:
            try:
                result = await asyncio.to_thread(configure_administrator)
            except SQLAlchemyError as error:
                sqlstate = getattr(getattr(error, "orig", None), "sqlstate", None)
                logger.warning("Administrator setup failed (%s, SQLSTATE %s). Retrying in 5 seconds.",
                               type(error).__name__, sqlstate)
                await asyncio.sleep(5)
            except ValueError as error:
                logger.error("%s", error)
                break
            else:
                if result == "created":
                    logger.info("Initial administrator created")
                elif result == "renamed":
                    logger.info("Administrator display name updated")
                break
    ready.set()


@asynccontextmanager
async def lifespan(app: FastAPI):
    ready = asyncio.Event()
    app.state.database_schema_ready = ready
    workers = []
    configure_admin = settings.admin_bootstrap_enabled or bool(settings.admin_email and settings.admin_display_name)
    if settings.database_auto_migrate or configure_admin:
        workers.append(asyncio.create_task(_prepare_database(ready, configure_admin)))
    else:
        ready.set()

    async def run_after_migration(worker, *args):
        await ready.wait()
        await worker(*args)

    if settings.public_writes_enabled:
        workers.extend((
            asyncio.create_task(run_after_migration(run_expiry_worker, SessionLocal)),
            asyncio.create_task(run_after_migration(_run_reward_expiry_worker)),
            asyncio.create_task(run_after_migration(run_exam_expiry_worker, SessionLocal)),
            asyncio.create_task(run_after_migration(run_guest_dump_delivery, SessionLocal)),
        ))
    try:
        yield
    finally:
        for worker in workers:
            worker.cancel()
        for worker in workers:
            with suppress(asyncio.CancelledError):
                await worker
        engine.dispose()


def create_app() -> FastAPI:
    application = FastAPI(
        title="CloGo API",
        version="1.0.0",
        description="Learning catalog, authenticated learner data, quizzes, exams, and quiz generation.",
        lifespan=lifespan,
    )
    application.state.limiter = Limiter(
        key_func=get_remote_address, default_limits=[settings.rate_limit]
    )
    register_api_middleware(application)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=[
            origin.strip()
            for origin in settings.cors_allowed_origins.split(",")
            if origin.strip()
        ],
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

    application.include_router(api_router)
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
    while True:
        try:
            await asyncio.to_thread(_sweep_reward_expiry)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception('Voucher expiry sweep failed; retrying shortly')
        await asyncio.sleep(60)


def _sweep_reward_expiry():
    with SessionLocal() as db:
        apply_due_expiries_and_reminders(db)
        expire_due_subscriptions(db)
        db.commit()


app = create_app()
