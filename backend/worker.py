"""Keep Cloudflare startup independent of the FastAPI application."""

from workers import Response, WorkerEntrypoint


HEALTH_PATHS = {"/api/health", "/health/live", "/health/ready"}
_database_lock = None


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
        from js import URL

        incoming = URL.new(request.url)
        path = incoming.pathname
        if path not in HEALTH_PATHS:
            return await _forward(request, incoming, self.env)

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
