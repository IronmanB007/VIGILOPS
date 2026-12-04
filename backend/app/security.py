"""
Temporary server-side operator API-key authentication for VIGILOPS domain routes.

Protects simulation and incident endpoints so unauthenticated callers cannot
trigger simulated incidents or read incident/telemetry records backed by the
server-side Supabase secret key. Health endpoints remain accessible.
"""

from __future__ import annotations

import hmac

from fastapi import HTTPException, Security, status
from fastapi.security import APIKeyHeader

from app.config import settings

OPERATOR_API_KEY_HEADER = "X-VIGILOPS-Operator-Key"

operator_api_key_scheme = APIKeyHeader(
    name=OPERATOR_API_KEY_HEADER,
    auto_error=False,
    description="Temporary server-side operator API key (VIGILOPS_OPERATOR_API_KEY).",
)


def is_valid_operator_api_key(
    provided_key: str | None,
    expected_key: str | None,
) -> bool:
    """Compare provided and expected operator API keys in constant time."""
    expected = (expected_key or "").strip()
    provided = (provided_key or "").strip()
    if not expected or not provided:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def verify_operator_api_key(
    provided_key: str | None = Security(operator_api_key_scheme),
) -> None:
    """
    FastAPI dependency enforcing `X-VIGILOPS-Operator-Key` on protected endpoints.

    Fails closed if `VIGILOPS_OPERATOR_API_KEY` is unconfigured on the server,
    and rejects missing or mismatched request keys with HTTP 401.
    """
    expected_secret = settings.vigilops_operator_api_key
    expected_key = (
        expected_secret.get_secret_value().strip()
        if expected_secret is not None
        else ""
    )

    if not expected_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Operator API authentication is not configured on the server.",
        )

    if not is_valid_operator_api_key(provided_key, expected_key):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid operator API key.",
            headers={"WWW-Authenticate": "ApiKey"},
        )
