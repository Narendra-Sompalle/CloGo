"""Share route registration between eager and request-time loading."""

from importlib import import_module
from typing import NamedTuple

from fastapi import FastAPI
from starlette.routing import compile_path, get_route_path

from app.api.routes.health import router as health_router


class RouteGroup(NamedTuple):
    module: str
    namespaces: tuple[str, ...]
    base: str = "/api/v1"
    export: str = "router"
    include_prefix: str = ""
    in_schema: bool = True


# Keep the full API's declaration order, including the legacy payment URLs.
PAYMENT_NAMESPACES = ("payments", "admin/payments", "webhooks/razorpay-subscriptions")
ROUTER_GROUPS = (
    RouteGroup("readiness", ("health/ready",), base=""),
    RouteGroup("catalog", (
        "providers", "catalog", "public/catalog", "public/courses", "certification-journeys",
        "credential-directory", "credential-pathways", "paths", "topics",
    )),
    RouteGroup("learners", ("learners",)),
    RouteGroup("quizzes", ("quizzes", "learners/{id}/courses", "learners/{id}/quiz-attempts")),
    RouteGroup("ai", ("ai/quizzes", "ai/tutor", "ai/runs")),
    RouteGroup("assessment_review", ("assessment-history",)),
    RouteGroup("content", ("content",)),
    RouteGroup("assets", (
        "course-assets", "topic-media", "paths/{id}/assets", "content/assets", "content/paths/{id}/assets",
    )),
    RouteGroup("practice_tests", ("exams", "public/practice", "practice-tests", "learners/{id}/practice-tests")),
    RouteGroup("exam_dumps", ("exams/{id}/dump",)),
    RouteGroup("exam_dumps", ("public/exams", "public/purchased-dump"), export="guest_router"),
    RouteGroup("final_exams", ("certificates", "final-exams", "learners/{id}/paths", "learners/{id}/certificates")),
    RouteGroup("auth", ("auth",)),
    RouteGroup("administrators", ("admin/administrators",)),
    RouteGroup("admin_overview", ("admin/overview",)),
    RouteGroup("social_auth", ("auth/providers", "auth/oauth", "auth/account/google")),
    RouteGroup("ai_usage", ("learners/{id}/ai-usage", "webhooks/razorpay")),
    RouteGroup("learner_profile", (
        "help", "public/progress-shares", "learners/{id}/feedback", "learners/{id}/progress-shares",
        "learners/{id}/resume", "learners/{id}/study-goal", "learners/{id}/study-plan", "learners/{id}/support-tickets",
    )),
    RouteGroup("quiz_challenges", ("quiz-challenges",)),
    RouteGroup("active_duels", ("active-duels",)),
    RouteGroup("coins", ("coins",)),
    RouteGroup("discussions", ("discussions",)),
    RouteGroup("learner_follows", ("learner-profiles",)),
    RouteGroup("payments", PAYMENT_NAMESPACES, include_prefix="/api/v1"),
    RouteGroup("payments", PAYMENT_NAMESPACES, base="/api", include_prefix="/api", in_schema=False),
    RouteGroup("cartoon_avatar", ("ai/cartoon-sprite",)),
    RouteGroup("learner_appearance", ("learners/{id}/appearance",)),
)


def _include_group(app, group):
    router = getattr(import_module(f"app.api.routes.{group.module}"), group.export)
    app.include_router(router, prefix=group.include_prefix, include_in_schema=group.in_schema)


def include_full_api(app):
    app.include_router(health_router)
    for group in ROUTER_GROUPS:
        _include_group(app, group)


class EdgeFastAPI(FastAPI):
    """Register route groups before dispatch using their declared namespaces."""

    def prepare_routes(self):
        self.include_router(health_router)
        self._api_offset = len(self.routes)
        self._loaded_groups = {}
        self._route_prefixes = [
            tuple(compile_path(f"{group.base}/{namespace}")[0] for namespace in group.namespaces)
            for group in ROUTER_GROUPS
        ]

    def _load_group(self, index):
        if index in self._loaded_groups:
            return
        # Cache the included routes in declaration order so matching does not depend
        # on which URLs the isolate has already seen. No await occurs during loading.
        start = len(self.routes)
        _include_group(self, ROUTER_GROUPS[index])
        self._loaded_groups[index] = added = self.routes[start:]
        insert_at = self._api_offset + sum(
            len(routes) for key, routes in self._loaded_groups.items() if key < index
        )
        self.routes[insert_at:] = added + self.routes[insert_at:start]
        self.openapi_schema = None

    def openapi(self):
        for index in range(len(ROUTER_GROUPS)):
            self._load_group(index)
        return super().openapi()

    def _matching_groups(self, path):
        path = path.rstrip("/")
        # Match on segment boundaries, including requests for slash redirects.
        prefixes = [path]
        prefixes.extend(path[:index] for index, char in enumerate(path) if char == "/" and index)
        for index, patterns in enumerate(self._route_prefixes):
            if any(pattern.fullmatch(prefix) for pattern in patterns for prefix in prefixes):
                yield index

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and not (
            scope["method"] == "OPTIONS" and any(
                key == b"access-control-request-method" for key, _ in scope["headers"]
            )
        ):
            for index in self._matching_groups(get_route_path(scope)):
                self._load_group(index)
        await super().__call__(scope, receive, send)
