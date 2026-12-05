"""
Supabase PostgREST repository layer for VIGILOPS.

Uses exact table and column names from `001_initial_schema.sql` and stays
compatible with `supabase-py` v2.x (`Client`).
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any
from uuid import UUID

if TYPE_CHECKING:
    from supabase import Client


class DatabaseRepositoryError(RuntimeError):
    """Raised when a Supabase repository read or write fails."""


class UniqueConstraintViolationError(DatabaseRepositoryError):
    """Raised when PostgreSQL rejects a write due to a unique index/constraint (23505)."""

    def __init__(self, message: str, *, constraint_name: str | None = None) -> None:
        self.constraint_name = constraint_name
        super().__init__(message)


class IncidentLifecycleConflictError(DatabaseRepositoryError):
    """Raised when a PostgreSQL trigger rejects an incident update due to lifecycle conflict."""


_CONSTRAINT_NAME_RE = re.compile(r'unique constraint\s+"([^"]+)"', re.IGNORECASE)

_RECOGNIZED_INCIDENT_CONFLICT_PATTERNS = (
    "cannot resolve incident while a runbook execution is queued or running",
    "cannot resolve incident while a succeeded runbook execution remains unverified",
    "while a runbook execution is queued or running",
    "while runbook executions are queued or running",
    "cannot escalate incident while",
)


def _extract_unique_violation(exc: Exception) -> UniqueConstraintViolationError | None:
    """Detect PostgreSQL 23505 unique-constraint violations from PostgREST API errors."""
    code = str(getattr(exc, "code", "") or "").strip()
    message = str(getattr(exc, "message", "") or str(exc) or "")
    details = str(getattr(exc, "details", "") or "")
    combined = f"{message} {details}".strip()
    if code == "23505" or "23505" in combined or "duplicate key value violates unique constraint" in combined.lower():
        match = _CONSTRAINT_NAME_RE.search(combined)
        constraint = match.group(1) if match else None
        return UniqueConstraintViolationError(
            "Database unique constraint violation prevented duplicate state.",
            constraint_name=constraint,
        )
    return None


def _extract_incident_lifecycle_conflict(exc: Exception) -> IncidentLifecycleConflictError | None:
    """Detect recognized 001_initial_schema.sql incident lifecycle trigger conflicts (P0001)."""
    code = str(getattr(exc, "code", "") or "").strip()
    if code and code != "P0001":
        return None
    message = str(getattr(exc, "message", "") or str(exc) or "").strip()
    details = str(getattr(exc, "details", "") or "").strip()
    combined_lower = f"{message} {details}".lower()
    is_resolved_immutable = "resolved incident" in combined_lower and "immutable" in combined_lower
    if is_resolved_immutable or any(pat in combined_lower for pat in _RECOGNIZED_INCIDENT_CONFLICT_PATTERNS):
        return IncidentLifecycleConflictError(message or "Incident lifecycle conflict enforced by database trigger.")
    return None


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
    """Create, read, and controlled update operations on `public.incidents`."""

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

    @staticmethod
    def update_fields(
        client: Client,
        incident_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        try:
            resp = (
                client.table("incidents")
                .update(payload)
                .eq("id", incident_id)
                .execute()
            )
        except Exception as exc:
            unique_err = _extract_unique_violation(exc)
            if unique_err is not None:
                raise unique_err from None
            conflict_err = _extract_incident_lifecycle_conflict(exc)
            if conflict_err is not None:
                raise conflict_err from None
            raise
        row = _first_row(resp)
        if row is None:
            raise DatabaseRepositoryError("Supabase did not return the updated incident record.")
        return row


class ApprovalRepository:
    """Create, read, and decision-update operations on `public.approvals`."""

    @staticmethod
    def create(client: Client, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            resp = client.table("approvals").insert(payload).execute()
        except Exception as exc:
            unique_err = _extract_unique_violation(exc)
            if unique_err is not None:
                raise unique_err from None
            raise
        row = _first_row(resp)
        if row is None:
            raise DatabaseRepositoryError("Supabase did not return the created approval record.")
        return row

    @staticmethod
    def get_by_id(client: Client, approval_id: str) -> dict[str, Any] | None:
        if not is_valid_uuid(approval_id):
            return None
        resp = (
            client.table("approvals")
            .select("*")
            .eq("id", approval_id)
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def list_approvals(
        client: Client,
        *,
        incident_id: str | None = None,
        status: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[dict[str, Any]], int]:
        query = client.table("approvals").select("*", count="exact")
        if incident_id:
            query = query.eq("incident_id", incident_id)
        if status:
            query = query.eq("status", status)

        end_index = offset + max(limit, 1) - 1
        resp = (
            query.order("requested_at", desc=True)
            .range(offset, end_index)
            .execute()
        )
        rows = _all_rows(resp)
        count = getattr(resp, "count", None)
        total = int(count) if isinstance(count, int) else len(rows)
        return rows, total

    @staticmethod
    def list_by_incident_id(client: Client, incident_id: str) -> list[dict[str, Any]]:
        resp = (
            client.table("approvals")
            .select("*")
            .eq("incident_id", incident_id)
            .order("requested_at", desc=True)
            .execute()
        )
        return _all_rows(resp)

    @staticmethod
    def get_pending_for_incident_action(
        client: Client,
        incident_id: str,
        action_key: str,
    ) -> dict[str, Any] | None:
        resp = (
            client.table("approvals")
            .select("*")
            .eq("incident_id", incident_id)
            .eq("requested_action_key", action_key)
            .eq("status", "pending")
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def update_from_pending(
        client: Client,
        approval_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any] | None:
        resp = (
            client.table("approvals")
            .update(payload)
            .eq("id", approval_id)
            .eq("status", "pending")
            .execute()
        )
        return _first_row(resp)


class RunbookExecutionRepository:
    """Create, read, and lifecycle-update operations on `public.runbook_executions`."""

    @staticmethod
    def create(client: Client, payload: dict[str, Any]) -> dict[str, Any]:
        try:
            resp = client.table("runbook_executions").insert(payload).execute()
        except Exception as exc:
            unique_err = _extract_unique_violation(exc)
            if unique_err is not None:
                raise unique_err from None
            raise
        row = _first_row(resp)
        if row is None:
            raise DatabaseRepositoryError("Supabase did not return the created execution record.")
        return row

    @staticmethod
    def get_by_id(client: Client, execution_id: str) -> dict[str, Any] | None:
        if not is_valid_uuid(execution_id):
            return None
        resp = (
            client.table("runbook_executions")
            .select("*")
            .eq("id", execution_id)
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def list_by_incident_id(client: Client, incident_id: str) -> list[dict[str, Any]]:
        resp = (
            client.table("runbook_executions")
            .select("*")
            .eq("incident_id", incident_id)
            .order("queued_at", desc=True)
            .execute()
        )
        return _all_rows(resp)

    @staticmethod
    def get_active_for_incident(client: Client, incident_id: str) -> dict[str, Any] | None:
        resp = (
            client.table("runbook_executions")
            .select("*")
            .eq("incident_id", incident_id)
            .in_("status", ["queued", "running"])
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def get_blocking_for_approval(client: Client, approval_id: str) -> dict[str, Any] | None:
        resp = (
            client.table("runbook_executions")
            .select("*")
            .eq("approval_id", approval_id)
            .in_("status", ["queued", "running", "succeeded"])
            .limit(1)
            .execute()
        )
        return _first_row(resp)

    @staticmethod
    def update_execution(
        client: Client,
        execution_id: str,
        payload: dict[str, Any],
        *,
        expected_status: str | None = None,
    ) -> dict[str, Any]:
        query = client.table("runbook_executions").update(payload).eq("id", execution_id)
        if expected_status is not None:
            query = query.eq("status", expected_status)
        try:
            resp = query.execute()
        except Exception as exc:
            unique_err = _extract_unique_violation(exc)
            if unique_err is not None:
                raise unique_err from None
            raise
        row = _first_row(resp)
        if row is None:
            raise DatabaseRepositoryError("Supabase did not return the updated execution record.")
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
