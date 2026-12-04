"""Incident lookup and serialization services for VIGILOPS."""

from typing import Any

from app.db.repositories import (
    IncidentEventRepository,
    IncidentRepository,
    RunbookRepository,
    ServiceRepository,
)


class IncidentNotFoundError(LookupError):
    """Raised when an incident cannot be found by ID or incident_key."""


def serialize_service_summary(row: dict[str, Any] | None) -> dict[str, Any] | None:
    """Map a `public.services` row to a `ServiceSummarySchema`-compatible dict."""
    if not row:
        return None
    return {
        "id": str(row["id"]),
        "slug": row["slug"],
        "name": row["name"],
        "service_type": row["service_type"],
        "environment": row["environment"],
        "status": row["status"],
        "host_identifier": row.get("host_identifier"),
        "owner_team": row.get("owner_team"),
    }


def serialize_runbook_summary(row: dict[str, Any] | None) -> dict[str, Any] | None:
    """Map a `public.runbooks` row to a `RunbookSummarySchema`-compatible dict."""
    if not row:
        return None
    return {
        "id": str(row["id"]),
        "code": row["code"],
        "name": row["name"],
        "incident_type": row["incident_type"],
        "risk_level": row["risk_level"],
        "approval_policy": row["approval_policy"],
        "auto_executable": bool(row["auto_executable"]),
        "is_active": bool(row["is_active"]),
        "version": int(row["version"]),
    }


def serialize_incident_event(row: dict[str, Any]) -> dict[str, Any]:
    """Map a `public.incident_events` row to an `IncidentEventResponse`-compatible dict."""
    return {
        "id": str(row["id"]),
        "incident_id": str(row["incident_id"]),
        "event_type": row["event_type"],
        "actor_type": row["actor_type"],
        "actor_identifier": row["actor_identifier"],
        "summary": row["summary"],
        "details": dict(row.get("details") or {}),
        "occurred_at": str(row["occurred_at"]),
        "created_at": str(row["created_at"]),
    }


def serialize_incident(
    row: dict[str, Any],
    *,
    service: dict[str, Any] | None = None,
    runbook: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Map a `public.incidents` row to an `IncidentResponse`-compatible dict."""
    telemetry_evidence = dict(row.get("telemetry_evidence") or {})
    is_simulated = (
        row.get("source_type") == "simulation"
        or bool(telemetry_evidence.get("simulated", False))
    )

    return {
        "id": str(row["id"]),
        "incident_key": row["incident_key"],
        "title": row["title"],
        "description": row["description"],
        "incident_type": row["incident_type"],
        "priority": row["priority"],
        "status": row["status"],
        "source_type": row["source_type"],
        "simulated": is_simulated,
        "agent_identifier": row["agent_identifier"],
        "service_id": str(row["service_id"]) if row.get("service_id") else None,
        "matched_runbook_id": str(row["matched_runbook_id"]) if row.get("matched_runbook_id") else None,
        "service": serialize_service_summary(service),
        "matched_runbook": serialize_runbook_summary(runbook),
        "telemetry_evidence": telemetry_evidence,
        "ai_analysis": dict(row.get("ai_analysis") or {}),
        "ai_recommendations": list(row.get("ai_recommendations") or []),
        "recovery_verified": bool(row.get("recovery_verified", False)),
        "recovery_verified_at": str(row["recovery_verified_at"]) if row.get("recovery_verified_at") else None,
        "resolution_notes": row.get("resolution_notes"),
        "detected_at": str(row["detected_at"]),
        "resolved_at": str(row["resolved_at"]) if row.get("resolved_at") else None,
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def list_incidents_with_relations(
    client: Any,
    *,
    priority: str | None = None,
    status: str | None = None,
    incident_type: str | None = None,
    source_type: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """Query incidents from Supabase and hydrate linked service/runbook summaries."""
    rows, total = IncidentRepository.list_incidents(
        client,
        priority=priority,
        status=status,
        incident_type=incident_type,
        source_type=source_type,
        limit=limit,
        offset=offset,
    )

    service_ids = [str(row["service_id"]) for row in rows if row.get("service_id")]
    runbook_ids = [str(row["matched_runbook_id"]) for row in rows if row.get("matched_runbook_id")]

    services_by_id = ServiceRepository.list_by_ids(client, service_ids)
    runbooks_by_id = RunbookRepository.list_by_ids(client, runbook_ids)

    items = [
        serialize_incident(
            row,
            service=services_by_id.get(str(row["service_id"])) if row.get("service_id") else None,
            runbook=runbooks_by_id.get(str(row["matched_runbook_id"])) if row.get("matched_runbook_id") else None,
        )
        for row in rows
    ]

    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def get_incident_detail_with_relations(client: Any, identifier: str) -> dict[str, Any]:
    """Retrieve one incident by UUID or `incident_key` together with its events."""
    row = IncidentRepository.get_by_id_or_key(client, identifier)
    if row is None:
        raise IncidentNotFoundError(f"Incident '{identifier}' was not found.")

    service = (
        ServiceRepository.get_by_id(client, str(row["service_id"]))
        if row.get("service_id")
        else None
    )
    runbook = (
        RunbookRepository.get_by_id(client, str(row["matched_runbook_id"]))
        if row.get("matched_runbook_id")
        else None
    )
    events = IncidentEventRepository.list_by_incident_id(client, str(row["id"]))

    return {
        "incident": serialize_incident(row, service=service, runbook=runbook),
        "events": [serialize_incident_event(event) for event in events],
    }
