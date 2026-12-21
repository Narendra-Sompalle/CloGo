"""Serve liveness in the snapshot and load FastAPI on the first API request."""

from workers import Response, WorkerEntrypoint


HEALTH_PATHS = {"/api/health", "/health/live", "/health/ready"}
_database_lock = None
_application = None


def _error(code, message, status=503, headers=None):
    return Response.json(
        {"error": {"code": code, "message": message, "details": {}}},
        status=status,
        headers=headers,
    )


def _health_headers(request, env):
    from re import fullmatch

    headers = {"Cache-Control": "no-store", "Vary": "Origin"}
    origin = request.headers.get("origin")
    allowed = getattr(env, "CORS_ORIGINS", None) or "http://localhost:5173,https://clogo.com"
    origins = {value.strip().rstrip("/") for value in allowed.split(",")}
    if origin and (origin in origins or fullmatch(r"https?://(localhost|127\.0\.0\.1)(:\d+)?", origin)):
        headers["Access-Control-Allow-Origin"] = origin
        headers["Access-Control-Allow-Credentials"] = "true"
    return headers


async def _database_ready(binding):
    from asyncio import Lock
    from contextlib import closing

    from pg8000 import dbapi

    global _database_lock
    if _database_lock is None:
        _database_lock = Lock()
    async with _database_lock:
        with closing(dbapi.connect(
            host=binding.host,
            port=int(binding.port),
            user=binding.user,
            password=binding.password,
            database=binding.database,
            # Hyperdrive provides the internal socket and manages TLS to Neon.
            ssl_context=False,
            timeout=5,
        )) as connection, closing(connection.cursor()) as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()


def _load_application(env):
    import os

    from anyio import to_thread
    from pydantic import AliasChoices

    from app.config import Settings

    # Workers exposes configuration as bindings. Only copy values accepted
    # by the application's existing settings model.
    for name, field in Settings.model_fields.items():
        alias = field.validation_alias
        keys = alias.choices if isinstance(alias, AliasChoices) else [name.upper()]
        for key in keys:
            value = getattr(env, key, None)
            if isinstance(value, str):
                os.environ[key] = value
    os.environ["STORAGE_PROVIDER"] = "disabled"

    async def run_inline(func, *args, limiter=None, **options):
        # Starlette uses AnyIO for synchronous routes and generator dependencies.
        # Workerd provides synchronous sockets via JSPI, but has no Python threads.
        if limiter is None:
            return func(*args)
        async with limiter:
            return func(*args)

    to_thread.run_sync = run_inline

    binding = getattr(env, "HYPERDRIVE", None)
    if binding is not None:
        from app import database

        # Retain plain values in the isolate. Open a new Hyperdrive socket in
        # the request that needs it, and let Hyperdrive manage TLS to Neon.
        host, port = binding.host, int(binding.port)
        user, password, dbname = binding.user, binding.password, binding.database

        def connect():
            from pg8000 import dbapi

            return dbapi.connect(
                host=host, port=port, user=user, password=password, database=dbname,
                ssl_context=False, timeout=5,
            )

        database.connection_factory = connect
        # Synchronous Hyperdrive calls can yield through the JS socket API.
        os.environ["DATABASE_POOL_SIZE"] = "1"
        os.environ["DATABASE_MAX_OVERFLOW"] = "0"

    from app.main import app

    return app


def _requires_origin(path):
    from re import fullmatch

    # These endpoints use the Linux rate limiter, native rendering, persistent
    # media, or outbound clients which are unavailable in the Worker runtime.
    patterns = (
        r"/(?:openapi\.json|docs(?:/oauth2-redirect)?|redoc)",
        r"/media(?:/.*)?",
        r"/api/v1/(?:auth|course-assets|topic-media)(?:/.*)?",
        r"/api/v1/content/(?:assets/.*|paths/[^/]+/assets|topics/[^/]+/pdf-source)",
        r"/api/v1/content/certificates/(?:inspect-zip|onboard|[^/]+/(?:onboard|dump))",
        r"/api/v1/public/progress-shares/[^/]+/image\.png",
        r"/api/v1/admin/administrators(?:/.*)?",
        r"/api/v1/learners/[^/]+/(?:certificates/[^/]+/(?:download|image\.png)|paths/[^/]+/completion)",
        r"/api/v1/learners/[^/]+/ai-usage/top-ups/checkout",
        r"/api/v1/final-exams/[^/]+/submit",
        r"/api/v1/(?:public/)?exams/[^/]+/dump(?:/.*)?",
        r"/api/v1/public/purchased-dump/download",
        r"/api/v1/public/courses/[^/]+/preview(?:/ask)?",
        r"/api/v1/(?:ai/(?:quizzes|tutor|cartoon-sprite)|.*/explain)",
        r"/api/(?:v1/)?(?:(?:admin/)?payments|webhooks)(?:/.*)?",
    )
    return any(fullmatch(pattern, path.rstrip("/")) for pattern in patterns)


async def _forward(request, incoming, env):
    from js import Object, Request, URL, fetch
    from pyodide.ffi import JsException, to_js

    origin = getattr(env, "API_ORIGIN", None)
    if not origin:
        return _error("upstream_unavailable", "Configure API_ORIGIN for this endpoint.")
    try:
        target = URL.new(origin)
    except JsException:
        return _error("upstream_unavailable", "API_ORIGIN is invalid.")
    if target.protocol != "https:" or target.username or target.password or target.hostname == incoming.hostname:
        return _error("upstream_unavailable", "API_ORIGIN must be a separate HTTPS origin.")

    target.pathname = incoming.pathname
    target.search = incoming.search
    forwarded = Request.new(target.href, request.js_object)
    forwarded.headers.delete("host")
    try:
        # Preserve streaming and let the browser handle OAuth redirects.
        return await fetch(forwarded, to_js({"redirect": "manual"}, dict_converter=Object.fromEntries))
    except JsException:
        return _error("upstream_unavailable", "The API origin could not be reached.", status=502)


class Default(WorkerEntrypoint):
    async def fetch(self, request):
        global _application

        from urllib.parse import unquote

        from js import URL

        incoming = URL.new(request.url)
        path = unquote(incoming.pathname)
        if path not in HEALTH_PATHS:
            binding = getattr(self.env, "HYPERDRIVE", None)
            origin = getattr(self.env, "API_ORIGIN", None)
            if _requires_origin(path) or (origin and binding is None):
                return await _forward(request, incoming, self.env)
            from workers import asgi

            if _application is None:
                _application = _load_application(self.env)
            return await asgi.fetch(_application, request, self.env, self.ctx)

        headers = _health_headers(request, self.env)
        if request.method == "OPTIONS":
            headers["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS"
            headers["Access-Control-Allow-Headers"] = request.headers.get("access-control-request-headers", "")
            headers["Vary"] += ", Access-Control-Request-Headers"
            return Response(None, status=204, headers=headers)
        if request.method not in {"GET", "HEAD"}:
            headers["Allow"] = "GET, HEAD, OPTIONS"
            return _error("request_error", "Method not allowed.", status=405, headers=headers)
        if path == "/health/ready":
            binding = getattr(self.env, "HYPERDRIVE", None)
            if binding is None and getattr(self.env, "API_ORIGIN", None):
                return await _forward(request, incoming, self.env)
            try:
                if binding is None:
                    raise RuntimeError("No Hyperdrive binding")
                await _database_ready(binding)
            except Exception:
                return _error("request_error", "Database unavailable", headers=headers)
            payload = {"status": "ready", "database": "ok"}
        else:
            payload = {"status": "ok"}
            if path == "/api/health":
                payload["runtime"] = "rest"
        return Response.json(payload, headers=headers)
