"""
Server-side Supabase client configuration for VIGILOPS.

This module reads `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from the backend
settings and provides a cached Supabase client and FastAPI dependency.
Never import or expose `SUPABASE_SECRET_KEY` in frontend code, API responses,
or logs.
"""

from functools import lru_cache
from typing import Annotated

from fastapi import Depends
from supabase import Client, create_client

from app.config import settings


class SupabaseConfigurationError(RuntimeError):
    """Raised when required Supabase backend credentials are missing or invalid."""


def _validate_supabase_credentials() -> tuple[str, str]:
    """Validate and return `(supabase_url, supabase_secret_key)` without logging secrets."""
    supabase_url = (settings.supabase_url or "").strip()
    secret_key = (
        settings.supabase_secret_key.get_secret_value().strip()
        if settings.supabase_secret_key is not None
        else ""
    )

    missing: list[str] = []
    if not supabase_url:
        missing.append("SUPABASE_URL")
    if not secret_key:
        missing.append("SUPABASE_SECRET_KEY")

    if missing:
        missing_vars = ", ".join(missing)
        raise SupabaseConfigurationError(
            f"Supabase backend client is not configured; missing required environment variable(s): {missing_vars}."
        )

    return supabase_url, secret_key


@lru_cache
def get_supabase_client() -> Client:
    """
    Create and cache the reusable server-side Supabase client.

    Fails with `SupabaseConfigurationError` if `SUPABASE_URL` or
    `SUPABASE_SECRET_KEY` is missing when requested.
    """
    supabase_url, secret_key = _validate_supabase_credentials()
    return create_client(supabase_url, secret_key)


def get_supabase() -> Client:
    """FastAPI dependency helper that provides the server-side Supabase client."""
    return get_supabase_client()


def check_supabase_connection() -> None:
    """
    Perform a real, read-only authenticated check against the Supabase project.

    Uses the existing server-side Supabase client to issue a minimal read-only
    Auth Admin query (`list_users(page=1, per_page=1)`), which verifies both
    project reachability and secret-key authentication without requiring any
    application tables or mutating any records.
    """
    client = get_supabase_client()
    client.auth.admin.list_users(page=1, per_page=1)


SupabaseClientDep = Annotated[Client, Depends(get_supabase)]
