"""Anonymous browser ownership for public practice and purchased PDFs."""

import hashlib
import re
import secrets

from fastapi import Request, Response


COOKIE_NAME = "clogo_guest"


def guest_browser_key(request: Request, response: Response | None = None) -> str | None:
    token = request.cookies.get(COOKIE_NAME, "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        if response is None:
            return None
        token = secrets.token_urlsafe(32)
        local = request.url.hostname in {"localhost", "127.0.0.1", "::1"}
        response.set_cookie(COOKIE_NAME, token, max_age=365 * 24 * 60 * 60,
                            secure=request.url.scheme == "https" or not local,
                            httponly=True, samesite="lax", path="/api/v1")
    return hashlib.sha256(token.encode()).hexdigest()
