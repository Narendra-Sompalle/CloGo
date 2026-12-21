"""Compatibility import for existing settings consumers."""

from app.config import Settings, get_settings, settings

__all__ = ["Settings", "get_settings", "settings"]
