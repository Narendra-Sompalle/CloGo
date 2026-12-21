"""Cloudflare bindings and the ASGI entry point."""

import asyncio
import os
from ipaddress import ip_address
from time import time

from limits.storage import Storage

from sqlalchemy import event
from workers import asgi, env

for name in (
    "AI_RUNTIME", "CORS_ORIGINS", "GEMINI_API_KEY", "GEMINI_MODEL_ID",
    "GEMINI_AVATAR_MODEL_ID", "AI_GENERATION_ENABLED", "PUBLIC_WRITES_ENABLED",
    "OAUTH_FRONTEND_URL", "OAUTH_CALLBACK_BASE_URL", "PUBLIC_CERTIFICATE_BASE_URL",
):
    value = getattr(env, name, None)
    if isinstance(value, str):
        os.environ[name] = value

# The Worker gets PostgreSQL credentials from Hyperdrive while serving requests.
os.environ["DATABASE_URL"] = "postgresql+pg8000://"
os.environ["STORAGE_PROVIDER"] = "disabled"
os.environ["BACKGROUND_JOBS_ENABLED"] = "false"

os.environ["RATE_LIMIT_STORAGE_URI"] = "worker-memory://"


class WorkerRateLimitStorage(Storage):
    """Keep SlowAPI's fixed windows without the default storage's timer threads."""

    STORAGE_SCHEME = ["worker-memory"]
    base_exceptions = ValueError

    def __init__(self, uri=None, **options):
        super().__init__(uri, **options)
        self.entries = {}
        self.sweep_at = 0.0

    def get(self, key):
        count, expiry = self.entries.get(key, (0, 0))
        if expiry <= time():
            self.entries.pop(key, None)
            return 0
        return count

    def incr(self, key, expiry, amount=1):
        now = time()
        if now >= self.sweep_at:
            self.entries = {key: entry for key, entry in self.entries.items() if entry[1] > now}
            self.sweep_at = now + 1
        count = self.get(key) + amount
        deadline = self.entries[key][1] if key in self.entries else now + expiry
        self.entries[key] = (count, deadline)
        return count

    def get_expiry(self, key):
        return self.entries.get(key, (0, time()))[1]

    def check(self):
        return True

    def clear(self, key):
        self.entries.pop(key, None)

    def reset(self):
        count = len(self.entries)
        self.entries.clear()
        return count


from app.database.session import get_engine
from app.main import app


@event.listens_for(get_engine(), "do_connect")
def connect_via_hyperdrive(dialect, record, args, kwargs):
    binding = env.HYPERDRIVE
    return dialect.dbapi.connect(
        host=binding.host,
        port=int(binding.port),
        user=binding.user,
        password=binding.password,
        database=binding.database,
        # The binding supplies an internal socket. Hyperdrive manages TLS to Neon.
        ssl_context=False,
    )


class WorkerRequests:
    def __init__(self, app):
        self.app = app
        self.database_lock = asyncio.Lock()

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = dict(scope["headers"])
        if connecting_ip := headers.get(b"cf-connecting-ip"):
            try:
                scope["client"] = (str(ip_address(connecting_ip.decode("ascii"))), 0)
            except ValueError:
                pass
        if scope["method"] == "OPTIONS" or scope["path"] in {"/api/health", "/health/live"}:
            await self.app(scope, receive, send)
            return
        # Serialize synchronous PostgreSQL operations per isolate.
        async with self.database_lock:
            await self.app(scope, receive, send)


app.add_middleware(WorkerRequests)
Default = asgi.entrypoint(app)
