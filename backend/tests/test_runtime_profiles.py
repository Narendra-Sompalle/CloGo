import re
from importlib import import_module

from app.api.router import ROUTER_GROUPS
from app.config import settings
from app.main import create_app


def test_edge_namespaces_cover_every_deferred_route(monkeypatch):
    monkeypatch.setattr(settings, "app_profile", "edge")
    edge = create_app()
    assert edge._loaded_groups == {}

    for index, group in enumerate(ROUTER_GROUPS):
        router = getattr(import_module(f"app.api.routes.{group.module}"), group.export)
        for route in router.routes:
            path = group.include_prefix + route.path
            sample = re.sub(r"\{[^}]+\}", "value", path)
            assert index in edge._matching_groups(sample), path

    monkeypatch.setattr(settings, "app_profile", "full")
    assert edge.openapi() == create_app().openapi()
