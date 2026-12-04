"""
Supabase PostgREST repository layer for VIGILOPS.

Uses exact table and column names from `001_initial_schema.sql` and stays
compatible with `supabase-py` v2.x (`Client`).
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
from uuid import UUID

if TYPE_CHECKING:
    from supabase import Client


class DatabaseRepositoryError(RuntimeError):
    """Raised when a Supabase repository read or write fails."""


def _first_row(response: Any) -> dict[str, Any] | None:
    data = getattr(response, "data", None)
    if isinstance(data, list) and data:
        return dict(data[0])
    if isinstance(data, dict):
        return dict(data)
    return None


def _all_rows(response: Any) -> list[dict[str, Any]]:
    data = getattr(response, "data", None)
    if isinstance(data, list):
        return [dict(row) for row in data]
    return []


def is_valid_uuid(value: str) -> bool:
    """Return True if `value` is a valid UUID string."""
    try:
        UUID(value)
        return True
    except (ValueError, TypeError, AttributeError):
        return False


class ServiceRepository:
    """Read operations on `public.services`."""

    @staticmethod
    def get_active_by_slug(client: Client, slug: str) -> dict[str, Any] | None:
        resp = (
            client.table("services")
            .select("*")
            .eq("slug", slug)
            .eq("is_active", True)
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def get_by_id(client: Client, service_id: str) -> dict[str, Any] | None:
        resp = (
            client.table("services")
            .select("*")
            .eq("id", service_id)
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def list_by_ids(client: Client, service_ids: list[str]) -> dict[str, dict[str, Any]]:
        unique_ids = sorted({sid for sid in service_ids if sid})
        if not unique_ids:
            return {}
        resp = client.table("services").select("*").in_("id", unique_ids).execute()
        return {row["id"]: row for row in _all_rows(resp) if "id" in row}


class RunbookRepository:
    """Read operations on `public.runbooks`."""

    @staticmethod
    def get_active_by_code(client: Client, code: str) -> dict[str, Any] | None:
        resp = (
            client.table("runbooks")
            .select("*")
            .eq("code", code)
            .eq("is_active", True)
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def get_by_id(client: Client, runbook_id: str) -> dict[str, Any] | None:
        resp = (
            client.table("runbooks")
            .select("*")
            .eq("id", runbook_id)
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def list_by_ids(client: Client, runbook_ids: list[str]) -> dict[str, dict[str, Any]]:
        unique_ids = sorted({rid for rid in runbook_ids if rid})
        if not unique_ids:
            return {}
        resp = client.table("runbooks").select("*").in_("id", unique_ids).execute()
        return {row["id"]: row for row in _all_rows(resp) if "id" in row}


class IncidentRepository:
    """Create and read operations on `public.incidents`."""

    @staticmethod
    def create(client: Client, payload: dict[str, Any]) -> dict[str, Any]:
        resp = client.table("incidents").insert(payload).execute()
        row = _first_row(resp)
        if row is None:
            raise DatabaseRepositoryError("Supabase did not return the created incident record.")
        return row

    @staticmethod
    def list_incidents(
        client: Client,
        *,
        priority: str | None = None,
        status: str | None = None,
        incident_type: str | None = None,
        source_type: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[dict[str, Any]], int]:
        query = client.table("incidents").select("*", count="exact")
        if priority:
            query = query.eq("priority", priority)
        if status:
            query = query.eq("status", status)
        if incident_type:
            query = query.eq("incident_type", incident_type)
        if source_type:
            query = query.eq("source_type", source_type)

        end_index = offset + max(limit, 1) - 1
        resp = (
            query.order("detected_at", desc=True)
            .range(offset, end_index)
            .execute()
        )
        rows = _all_rows(resp)
        count = getattr(resp, "count", None)
        total = int(count) if isinstance(count, int) else len(rows)
        return rows, total

    @staticmethod
    def get_by_id_or_key(client: Client, identifier: str) -> dict[str, Any] | None:
        column = "id" if is_valid_uuid(identifier) else "incident_key"
        resp = (
            client.table("incidents")
            .select("*")
            .eq(column, identifier)
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def update_ai_analysis(
        client: Client,
        incident_id: str,
        *,
        ai_analysis: dict[str, Any],
        ai_recommendations: list[dict[str, Any]],
    ) -> dict[str, Any]:
        resp = (
            client.table("incidents")
            .update(
                {
                    "ai_analysis": ai_analysis,
                    "ai_recommendations": ai_recommendations,
                }
            )
            .eq("id", incident_id)
            .execute()
        )
        row = _first_row(resp)
        if row is None:
            raise DatabaseRepositoryError("Supabase did not return the updated incident record.")
        return row


class IncidentEventRepository:
    """Create and read chronological timeline rows in `public.incident_events`."""

    @staticmethod
    def create(client: Client, payload: dict[str, Any]) -> dict[str, Any]:
        resp = client.table("incident_events").insert(payload).execute()
        row = _first_row(resp)
        if row is None:
            raise DatabaseRepositoryError("Supabase did not return the created incident_event record.")
        return row

    @staticmethod
    def list_by_incident_id(client: Client, incident_id: str) -> list[dict[str, Any]]:
        resp = (
            client.table("incident_events")
            .select("*")
            .eq("incident_id", incident_id)
            .order("occurred_at", desc=False)
            .execute()
        )
        return _all_rows(resp)


class AuditLogRepository:
    """Append-only write operations on `public.audit_logs`."""

    @staticmethod
    def create(client: Client, payload: dict[str, Any]) -> dict[str, Any]:
        resp = client.table("audit_logs").insert(payload).execute()
        row = _first_row(resp)
        if row is None:
            raise DatabaseRepositoryError("Supabase did not return the created audit_log record.")
        return row
