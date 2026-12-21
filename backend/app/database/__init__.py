"""Database engine, sessions, and declarative base."""

from collections.abc import Callable
from typing import Any

# Adapters can supply a connection factory before the first database request.
connection_factory: Callable[[], Any] | None = None
