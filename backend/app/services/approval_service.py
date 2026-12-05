"""
Controlled human approval workflow service for VIGILOPS Phase 4.

Enforces backend-authoritative safety policies aligned with `001_initial_schema.sql`
and `003_execution_idempotency_guards.sql`:
- P1 incidents and `human_led_only` runbooks are strictly blocked from automated approvals.
- Only backend-allowlisted actions and validated parameters may enter approval flow.
- Pending approvals are bound to incident priority and runbook version/risk snapshots.
- Expired or already-decided approvals are immutable and cannot be re-decided.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from app.db.repositories import (
    ApprovalRepository,
    AuditLogRepository,
    IncidentEventRepository,
    IncidentRepository,
    RunbookExecutionRepository,
    RunbookRepository,
    ServiceRepository,
    UniqueConstraintViolationError,
)
from app.services.incident_service import (
    IncidentNotFoundError,
    serialize_incident,
    serialize_incident_event,
)
from app.services.policy_service import PriorityDecision, evaluate_incident_policy
from app.services.simulation_service import sanitize_ip_address


class PolicyViolationError(PermissionError):
    """Raised when P1 or human_led_only policy blocks automated approval/remediation."""


class ApprovalNotFoundError(LookupError):
    """Raised when an approval record cannot be found."""


class ApprovalConflictError(RuntimeError):
    """Raised on duplicate pending approval, resolved incident, expiry, or terminal state conflict."""


class ApprovalDependencyError(RuntimeError):
    """Raised when required linked incident runbook or service metadata is missing/invalid."""


class ActionValidationError(ValueError):
    """Raised when action_key or action_parameters fail matched-runbook allowlist validation."""


class ApprovalPartialFailureError(RuntimeError):
    """Raised when an approval row changed state but follow-up persistence failed."""

    def __init__(
        self,
        *,
        approval_id: str,
        incident_id: str,
        failed_step: str,
        cause_type: str,
        approval_status: str | None = None,
        incident_status: str | None = None,
    ) -> None:
        self.approval_id = approval_id
        self.incident_id = incident_id
        self.failed_step = failed_step
        self.cause_type = cause_type
        self.approval_status = approval_status
        self.incident_status = incident_status
        state_bits = [
            bit
            for bit in (
                f"approval_status={approval_status}" if approval_status else None,
                f"incident_status={incident_status}" if incident_status else None,
            )
            if bit is not None
        ]
        state_suffix = f" [{', '.join(state_bits)}]" if state_bits else ""
        super().__init__(
            f"Approval '{approval_id}' persisted{state_suffix}, but sequential write '{failed_step}' failed ({cause_type})."
        )


def utc_now(now: datetime | None = None) -> datetime:
    """Return a timezone-aware UTC datetime."""
    if now is None:
        return datetime.now(timezone.utc)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def to_utc_iso(dt: datetime) -> str:
    """Format a datetime as UTC ISO-8601 with trailing `Z`."""
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def parse_utc_iso(value: str | datetime | None) -> datetime | None:
    """Parse an ISO-8601 timestamp string or datetime into UTC."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return utc_now(value)
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = datetime.fromisoformat(text)
    return utc_now(parsed)


def _is_scalar(value: Any) -> bool:
    return isinstance(value, (str, int, float, bool))


def _strict_value_in_allowed(value: Any, allowed_values: list[Any]) -> bool:
    for item in allowed_values:
        if isinstance(value, bool) != isinstance(item, bool):
            continue
        if value == item:
            return True
    return False


def validate_allowlisted_action_and_parameters(
    runbook: dict[str, Any],
    service: dict[str, Any] | None,
    action_key: str,
    action_parameters: dict[str, Any] | None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """
    Validate `action_key` and `action_parameters` against `runbook.allowlisted_actions`.

    Returns `(matched_allowlist_entry, normalized_parameters)`.
    """
    raw_params = dict(action_parameters or {})
    allowlisted = runbook.get("allowlisted_actions")
    if not isinstance(allowlisted, list):
        raise ActionValidationError(f"Runbook '{runbook.get('code')}' has no valid allowlisted_actions.")

    matched_entry: dict[str, Any] | None = None
    for entry in allowlisted:
        if isinstance(entry, dict) and str(entry.get("action_key") or "").strip() == action_key:
            matched_entry = dict(entry)
            break
        if isinstance(entry, str) and entry.strip() == action_key:
            matched_entry = {"action_key": entry.strip(), "auto_executable": False, "allowed_parameters": {}}
            break

    if matched_entry is None:
        raise ActionValidationError(
            f"Action '{action_key}' is not allowlisted by matched runbook '{runbook.get('code')}'."
        )

    allowed_params_spec = matched_entry.get("allowed_parameters")
    if allowed_params_spec is None:
        allowed_params_spec = {}
    if not isinstance(allowed_params_spec, dict):
        raise ActionValidationError(
            f"Runbook '{runbook.get('code')}' defines invalid allowed_parameters metadata."
        )

    normalized: dict[str, Any] = {}
    for key, val in raw_params.items():
        if not isinstance(key, str) or not key.strip():
            raise ActionValidationError("Action parameter keys must be non-empty strings.")
        if key not in allowed_params_spec:
            raise ActionValidationError(
                f"Parameter '{key}' is not allowed for action '{action_key}' on runbook '{runbook.get('code')}'."
            )
        if not _is_scalar(val):
            raise ActionValidationError(
                f"Parameter '{key}' must be a scalar string, number, or boolean value."
            )
        allowed_choices = allowed_params_spec.get(key)
        if not isinstance(allowed_choices, list) or not _strict_value_in_allowed(val, allowed_choices):
            raise ActionValidationError(
                f"Value {val!r} is not allowed for parameter '{key}' on action '{action_key}'."
            )
        if key == "service_slug" and service is not None and val != service.get("slug"):
            raise ActionValidationError(
                f"Parameter 'service_slug' ({val!r}) does not match incident target service '{service.get('slug')}'."
            )
        normalized[key] = val

    return matched_entry, normalized


def _best_effort_denied_audit(
    client: Any,
    *,
    event_category: str,
    action: str,
    actor_type: str,
    actor_identifier: str,
    incident_id: str | None,
    approval_id: str | None,
    runbook_id: str | None,
    execution_id: str | None = None,
    source_ip: str | None,
    reason: str,
    metadata: dict[str, Any],
    occurred_at: str,
) -> None:
    try:
        AuditLogRepository.create(
            client,
            {
                "event_category": event_category,
                "action": action,
                "outcome": "denied",
                "actor_type": actor_type,
                "actor_identifier": actor_identifier,
                "incident_id": incident_id,
                "approval_id": approval_id,
                "runbook_id": runbook_id,
                "execution_id": execution_id,
                "source_ip": sanitize_ip_address(source_ip),
                "reason": reason,
                "metadata": metadata,
                "occurred_at": occurred_at,
            },
        )
    except Exception:
        # Rejection errors must still surface their domain HTTP error even if audit insert fails.
        pass


def serialize_approval(row: dict[str, Any]) -> dict[str, Any]:
    """Map a `public.approvals` row to an `ApprovalResponse`-compatible dict."""
    return {
        "id": str(row["id"]),
        "incident_id": str(row["incident_id"]),
        "runbook_id": str(row["runbook_id"]),
        "runbook_version": int(row["runbook_version"]),
        "priority_snapshot": row["priority_snapshot"],
        "requested_action_key": row["requested_action_key"],
        "requested_action_summary": row["requested_action_summary"],
        "action_parameters": dict(row.get("action_parameters") or {}),
        "risk_level": row["risk_level"],
        "justification": row.get("justification"),
        "status": row["status"],
        "requested_by": row["requested_by"],
        "reviewer_identifier": row.get("reviewer_identifier"),
        "decision_notes": row.get("decision_notes"),
        "requested_at": str(row["requested_at"]),
        "expires_at": str(row["expires_at"]) if row.get("expires_at") else None,
        "decided_at": str(row["decided_at"]) if row.get("decided_at") else None,
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def _load_incident_relations(
    client: Any,
    incident: dict[str, Any],
) -> tuple[dict[str, Any] | None, dict[str, Any]]:
    service = (
        ServiceRepository.get_by_id(client, str(incident["service_id"]))
        if incident.get("service_id")
        else None
    )
    if incident.get("service_id") and service is None:
        raise ApprovalDependencyError("Incident references a service that could not be found.")

    if not incident.get("matched_runbook_id"):
        raise ApprovalDependencyError("Incident has no matched_runbook_id configured.")

    runbook = RunbookRepository.get_by_id(client, str(incident["matched_runbook_id"]))
    if runbook is None:
        raise ApprovalDependencyError("Incident matched_runbook_id was not found.")

    if runbook.get("incident_type") != incident.get("incident_type"):
        raise ApprovalDependencyError("Matched runbook incident_type does not match incident type.")

    return service, runbook


def _is_simulated_incident(incident: dict[str, Any]) -> bool:
    evidence = incident.get("telemetry_evidence") or {}
    return incident.get("source_type") == "simulation" or bool(evidence.get("simulated", False))


def _expire_stale_pending_approval(
    client: Any,
    *,
    approval: dict[str, Any],
    incident: dict[str, Any],
    actor_identifier: str,
    source_ip: str | None,
    now_dt: datetime,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Transition an expired `pending` approval to `expired` and write event/audit records."""
    approval_id = str(approval["id"])
    incident_id = str(incident["id"])
    now_iso = to_utc_iso(now_dt)

    expired_row = ApprovalRepository.update_from_pending(
        client,
        approval_id,
        {"status": "expired"},
    )
    if expired_row is None:
        raise ApprovalConflictError(
            f"Approval '{approval_id}' is no longer pending and could not be expired."
        )

    updated_incident = incident
    try:
        if incident.get("status") == "awaiting_approval":
            remaining_pending = [
                row
                for row in ApprovalRepository.list_by_incident_id(client, incident_id)
                if row.get("status") == "pending" and str(row.get("id")) != approval_id
            ]
            if not remaining_pending:
                updated_incident = IncidentRepository.update_fields(
                    client,
                    incident_id,
                    {"status": "triaging"},
                )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="expiry_incidents",
            cause_type=type(exc).__name__,
            approval_status="expired",
            incident_status=str(incident.get("status") or ""),
        ) from None

    try:
        IncidentEventRepository.create(
            client,
            {
                "incident_id": incident_id,
                "event_type": "approval_decision",
                "actor_type": "system",
                "actor_identifier": "vigilops-policy-engine",
                "summary": (
                    f"Approval {approval_id} for action '{approval['requested_action_key']}' expired before human decision."
                ),
                "details": {
                    "simulated": _is_simulated_incident(updated_incident),
                    "approval_id": approval_id,
                    "action_key": approval["requested_action_key"],
                    "status": "expired",
                    "expired_at": now_iso,
                },
                "occurred_at": now_iso,
            },
        )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="expiry_incident_events",
            cause_type=type(exc).__name__,
            approval_status="expired",
            incident_status=str(updated_incident.get("status") or ""),
        ) from None

    try:
        AuditLogRepository.create(
            client,
            {
                "event_category": "approval_decision",
                "action": "approval_expired",
                "outcome": "denied",
                "actor_type": "human",
                "actor_identifier": actor_identifier,
                "incident_id": incident_id,
                "approval_id": approval_id,
                "runbook_id": str(approval["runbook_id"]),
                "execution_id": None,
                "source_ip": sanitize_ip_address(source_ip),
                "reason": "Pending approval request exceeded its expires_at window.",
                "metadata": {
                    "simulated": _is_simulated_incident(updated_incident),
                    "action_key": approval["requested_action_key"],
                    "expires_at": approval.get("expires_at"),
                },
                "occurred_at": now_iso,
            },
        )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="expiry_audit_logs",
            cause_type=type(exc).__name__,
            approval_status="expired",
            incident_status=str(updated_incident.get("status") or ""),
        ) from None
    return expired_row, updated_incident


def request_approval(
    client: Any,
    incident_identifier: str,
    *,
    action_key: str,
    action_parameters: dict[str, Any] | None,
    requested_by: str,
    justification: str | None = None,
    expires_in_minutes: int | None = 60,
    source_ip: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Create a pending human approval request for a P2/P3 (or manual P4) incident."""
    now_dt = utc_now(now)
    now_iso = to_utc_iso(now_dt)

    incident = IncidentRepository.get_by_id_or_key(client, incident_identifier)
    if incident is None:
        raise IncidentNotFoundError(f"Incident '{incident_identifier}' was not found.")

    incident_id = str(incident["id"])
    service, runbook = _load_incident_relations(client, incident)
    runbook_id = str(runbook["id"])
    simulated = _is_simulated_incident(incident)

    if incident.get("status") == "resolved":
        reason = f"Incident '{incident['incident_key']}' is already resolved and cannot accept approvals."
        _best_effort_denied_audit(
            client,
            event_category="policy_enforcement",
            action="approval_request_rejected",
            actor_type="human",
            actor_identifier=requested_by,
            incident_id=incident_id,
            approval_id=None,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"action_key": action_key, "incident_status": "resolved", "simulated": simulated},
            occurred_at=now_iso,
        )
        raise ApprovalConflictError(reason)

    policy = evaluate_incident_policy(
        PriorityDecision(priority=incident["priority"], rationale="Persisted backend incident priority."),
        runbook,
        action_key,
    )
    if policy.human_led_only:
        reason = (
            f"Incident '{incident['incident_key']}' ({incident['priority']}, runbook {runbook['code']}) "
            "enforces human_led_only policy and is blocked from automated approval requests."
        )
        _best_effort_denied_audit(
            client,
            event_category="policy_enforcement",
            action="approval_request_denied",
            actor_type="human",
            actor_identifier=requested_by,
            incident_id=incident_id,
            approval_id=None,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={
                "priority": incident["priority"],
                "approval_policy": runbook.get("approval_policy"),
                "action_key": action_key,
                "simulated": simulated,
            },
            occurred_at=now_iso,
        )
        raise PolicyViolationError(reason)

    if not bool(runbook.get("is_active", False)):
        reason = f"Matched runbook '{runbook['code']}' is inactive and cannot accept approvals."
        _best_effort_denied_audit(
            client,
            event_category="policy_enforcement",
            action="approval_request_rejected",
            actor_type="human",
            actor_identifier=requested_by,
            incident_id=incident_id,
            approval_id=None,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"runbook_code": runbook["code"], "action_key": action_key, "simulated": simulated},
            occurred_at=now_iso,
        )
        raise ApprovalConflictError(reason)

    try:
        allow_entry, normalized_params = validate_allowlisted_action_and_parameters(
            runbook,
            service,
            action_key,
            action_parameters,
        )
    except ActionValidationError as exc:
        _best_effort_denied_audit(
            client,
            event_category="policy_enforcement",
            action="approval_action_rejected",
            actor_type="human",
            actor_identifier=requested_by,
            incident_id=incident_id,
            approval_id=None,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=str(exc),
            metadata={
                "rejected_action_key": action_key,
                "rejected_parameters": dict(action_parameters or {}),
                "runbook_code": runbook["code"],
                "simulated": simulated,
            },
            occurred_at=now_iso,
        )
        raise

    active_exec = RunbookExecutionRepository.get_active_for_incident(client, incident_id)
    if active_exec is not None:
        reason = (
            f"Incident '{incident['incident_key']}' already has an active runbook execution "
            f"({active_exec['id']}, status={active_exec['status']})."
        )
        _best_effort_denied_audit(
            client,
            event_category="policy_enforcement",
            action="approval_request_rejected",
            actor_type="human",
            actor_identifier=requested_by,
            incident_id=incident_id,
            approval_id=None,
            runbook_id=runbook_id,
            execution_id=str(active_exec["id"]),
            source_ip=source_ip,
            reason=reason,
            metadata={"action_key": action_key, "simulated": simulated},
            occurred_at=now_iso,
        )
        raise ApprovalConflictError(reason)

    existing_pending = ApprovalRepository.get_pending_for_incident_action(
        client,
        incident_id,
        action_key,
    )
    if existing_pending is not None:
        expires_dt = parse_utc_iso(existing_pending.get("expires_at"))
        if expires_dt is not None and now_dt >= expires_dt:
            _, incident = _expire_stale_pending_approval(
                client,
                approval=existing_pending,
                incident=incident,
                actor_identifier=requested_by,
                source_ip=source_ip,
                now_dt=now_dt,
            )
        else:
            reason = (
                f"A pending approval ({existing_pending['id']}) already exists for incident "
                f"'{incident['incident_key']}' and action '{action_key}'."
            )
            _best_effort_denied_audit(
                client,
                event_category="approval_decision",
                action="duplicate_pending_approval_rejected",
                actor_type="human",
                actor_identifier=requested_by,
                incident_id=incident_id,
                approval_id=str(existing_pending["id"]),
                runbook_id=runbook_id,
                source_ip=source_ip,
                reason=reason,
                metadata={"action_key": action_key, "simulated": simulated},
                occurred_at=now_iso,
            )
            raise ApprovalConflictError(reason)

    expires_iso = (
        to_utc_iso(now_dt + timedelta(minutes=expires_in_minutes))
        if expires_in_minutes is not None
        else None
    )
    action_summary = str(allow_entry.get("summary") or f"Execute {action_key} via {runbook['code']}")

    approval_payload = {
        "incident_id": incident_id,
        "runbook_id": runbook_id,
        "runbook_version": int(runbook["version"]),
        "priority_snapshot": incident["priority"],
        "requested_action_key": action_key,
        "requested_action_summary": action_summary,
        "action_parameters": normalized_params,
        "risk_level": str(runbook["risk_level"]),
        "justification": justification,
        "status": "pending",
        "requested_by": requested_by,
        "reviewer_identifier": None,
        "decision_notes": None,
        "requested_at": now_iso,
        "expires_at": expires_iso,
        "decided_at": None,
    }

    try:
        created_approval = ApprovalRepository.create(client, approval_payload)
    except UniqueConstraintViolationError:
        reason = (
            f"Duplicate pending approval blocked by database idempotency guard for incident "
            f"'{incident['incident_key']}' and action '{action_key}'."
        )
        _best_effort_denied_audit(
            client,
            event_category="approval_decision",
            action="duplicate_pending_approval_rejected",
            actor_type="human",
            actor_identifier=requested_by,
            incident_id=incident_id,
            approval_id=None,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"action_key": action_key, "simulated": simulated},
            occurred_at=now_iso,
        )
        raise ApprovalConflictError(reason) from None

    approval_id = str(created_approval["id"])

    try:
        updated_incident = (
            IncidentRepository.update_fields(
                client,
                incident_id,
                {"status": "awaiting_approval"},
            )
            if incident.get("status") != "awaiting_approval"
            else incident
        )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="incidents",
            cause_type=type(exc).__name__,
            approval_status="pending",
            incident_status=str(incident.get("status") or ""),
        ) from None

    try:
        created_event = IncidentEventRepository.create(
            client,
            {
                "incident_id": incident_id,
                "event_type": "approval_requested",
                "actor_type": "human",
                "actor_identifier": requested_by,
                "summary": (
                    f"Approval requested by {requested_by} for '{action_key}' on "
                    f"{incident['incident_key']} ({incident['priority']}, {runbook['code']})."
                ),
                "details": {
                    "simulated": simulated,
                    "approval_id": approval_id,
                    "action_key": action_key,
                    "action_parameters": normalized_params,
                    "runbook_code": runbook["code"],
                    "runbook_version": int(runbook["version"]),
                    "priority_snapshot": incident["priority"],
                    "expires_at": expires_iso,
                },
                "occurred_at": now_iso,
            },
        )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="incident_events",
            cause_type=type(exc).__name__,
            approval_status="pending",
            incident_status=str(updated_incident.get("status") or ""),
        ) from None

    try:
        created_audit = AuditLogRepository.create(
            client,
            {
                "event_category": "approval_decision",
                "action": "approval_requested",
                "outcome": "allowed",
                "actor_type": "human",
                "actor_identifier": requested_by,
                "incident_id": incident_id,
                "approval_id": approval_id,
                "runbook_id": runbook_id,
                "execution_id": None,
                "source_ip": sanitize_ip_address(source_ip),
                "reason": justification or action_summary,
                "metadata": {
                    "simulated": simulated,
                    "action_key": action_key,
                    "action_parameters": normalized_params,
                    "priority_snapshot": incident["priority"],
                    "runbook_code": runbook["code"],
                    "runbook_version": int(runbook["version"]),
                    "expires_at": expires_iso,
                },
                "occurred_at": now_iso,
            },
        )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="audit_logs",
            cause_type=type(exc).__name__,
            approval_status="pending",
            incident_status=str(updated_incident.get("status") or ""),
        ) from None

    return {
        "approval": serialize_approval(created_approval),
        "incident": serialize_incident(updated_incident, service=service, runbook=runbook),
        "event": serialize_incident_event(created_event),
        "audit_log_id": str(created_audit["id"]),
    }


def decide_approval(
    client: Any,
    approval_id: str,
    *,
    decision: str,
    reviewer_identifier: str,
    decision_notes: str | None = None,
    source_ip: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Approve or reject an existing pending approval request."""
    now_dt = utc_now(now)
    now_iso = to_utc_iso(now_dt)

    approval = ApprovalRepository.get_by_id(client, approval_id)
    if approval is None:
        raise ApprovalNotFoundError(f"Approval '{approval_id}' was not found.")

    incident_id = str(approval["incident_id"])
    incident = IncidentRepository.get_by_id_or_key(client, incident_id)
    if incident is None:
        raise ApprovalDependencyError(f"Parent incident '{incident_id}' for approval '{approval_id}' not found.")

    service, runbook = _load_incident_relations(client, incident)
    runbook_id = str(runbook["id"])
    simulated = _is_simulated_incident(incident)

    if approval.get("status") != "pending":
        reason = (
            f"Approval '{approval_id}' is already in terminal status '{approval.get('status')}' "
            "and cannot be modified."
        )
        _best_effort_denied_audit(
            client,
            event_category="approval_decision",
            action="approval_decision_rejected",
            actor_type="human",
            actor_identifier=reviewer_identifier,
            incident_id=incident_id,
            approval_id=approval_id,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"current_status": approval.get("status"), "decision": decision, "simulated": simulated},
            occurred_at=now_iso,
        )
        raise ApprovalConflictError(reason)

    if (
        incident.get("priority") == "P1"
        or approval.get("priority_snapshot") == "P1"
        or runbook.get("approval_policy") == "human_led_only"
    ):
        reason = "P1 or human_led_only incidents cannot be decided via automated approvals."
        _best_effort_denied_audit(
            client,
            event_category="policy_enforcement",
            action="approval_decision_denied",
            actor_type="human",
            actor_identifier=reviewer_identifier,
            incident_id=incident_id,
            approval_id=approval_id,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"decision": decision, "simulated": simulated},
            occurred_at=now_iso,
        )
        raise PolicyViolationError(reason)

    if incident.get("status") == "resolved":
        reason = f"Incident '{incident['incident_key']}' is resolved; pending approvals can no longer be decided."
        _best_effort_denied_audit(
            client,
            event_category="approval_decision",
            action="approval_decision_rejected",
            actor_type="human",
            actor_identifier=reviewer_identifier,
            incident_id=incident_id,
            approval_id=approval_id,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"decision": decision, "incident_status": "resolved", "simulated": simulated},
            occurred_at=now_iso,
        )
        raise ApprovalConflictError(reason)

    expires_dt = parse_utc_iso(approval.get("expires_at"))
    if expires_dt is not None and now_dt >= expires_dt:
        _expire_stale_pending_approval(
            client,
            approval=approval,
            incident=incident,
            actor_identifier=reviewer_identifier,
            source_ip=source_ip,
            now_dt=now_dt,
        )
        raise ApprovalConflictError(
            f"Approval '{approval_id}' expired at {approval.get('expires_at')} and cannot be {decision}ed."
        )

    if decision == "approve":
        drift_reason: str | None = None
        if str(runbook["id"]) != str(approval["runbook_id"]):
            drift_reason = (
                f"Approval runbook_id ({approval['runbook_id']}) no longer matches "
                f"incident matched_runbook_id ({runbook['id']})."
            )
        elif not bool(runbook.get("is_active", False)):
            drift_reason = f"Runbook '{runbook['code']}' is inactive and cannot be approved."
        elif int(runbook["version"]) != int(approval["runbook_version"]):
            drift_reason = (
                f"Approval runbook_version ({approval['runbook_version']}) no longer matches "
                f"active runbook version ({runbook['version']})."
            )
        elif str(incident["priority"]) != str(approval["priority_snapshot"]):
            drift_reason = (
                f"Incident priority changed from {approval['priority_snapshot']} to {incident['priority']}."
            )
        elif str(runbook["risk_level"]) != str(approval["risk_level"]):
            drift_reason = "Runbook risk_level changed since approval request was created."
        else:
            try:
                validate_allowlisted_action_and_parameters(
                    runbook,
                    service,
                    str(approval["requested_action_key"]),
                    dict(approval.get("action_parameters") or {}),
                )
            except ActionValidationError as exc:
                drift_reason = str(exc)

        if drift_reason is not None:
            _best_effort_denied_audit(
                client,
                event_category="policy_enforcement",
                action="approval_decision_rejected",
                actor_type="human",
                actor_identifier=reviewer_identifier,
                incident_id=incident_id,
                approval_id=approval_id,
                runbook_id=runbook_id,
                source_ip=source_ip,
                reason=drift_reason,
                metadata={"decision": decision, "simulated": simulated},
                occurred_at=now_iso,
            )
            raise ApprovalConflictError(drift_reason)

    requested_dt = parse_utc_iso(approval.get("requested_at")) or now_dt
    decided_dt = now_dt if now_dt >= requested_dt else requested_dt
    decided_iso = to_utc_iso(decided_dt)
    target_status = "approved" if decision == "approve" else "rejected"

    updated_approval = ApprovalRepository.update_from_pending(
        client,
        approval_id,
        {
            "status": target_status,
            "reviewer_identifier": reviewer_identifier,
            "decision_notes": decision_notes,
            "decided_at": decided_iso,
        },
    )
    if updated_approval is None:
        raise ApprovalConflictError(
            f"Approval '{approval_id}' was already decided concurrently."
        )

    try:
        updated_incident = incident
        if incident.get("status") == "awaiting_approval":
            remaining_pending = [
                row
                for row in ApprovalRepository.list_by_incident_id(client, incident_id)
                if row.get("status") == "pending" and str(row.get("id")) != approval_id
            ]
            if not remaining_pending:
                updated_incident = IncidentRepository.update_fields(
                    client,
                    incident_id,
                    {"status": "triaging"},
                )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="incidents",
            cause_type=type(exc).__name__,
            approval_status=target_status,
            incident_status=str(incident.get("status") or ""),
        ) from None

    try:
        created_event = IncidentEventRepository.create(
            client,
            {
                "incident_id": incident_id,
                "event_type": "approval_decision",
                "actor_type": "human",
                "actor_identifier": reviewer_identifier,
                "summary": (
                    f"Approval {approval_id} for '{approval['requested_action_key']}' was {target_status} "
                    f"by {reviewer_identifier}."
                ),
                "details": {
                    "simulated": simulated,
                    "approval_id": approval_id,
                    "decision": target_status,
                    "action_key": approval["requested_action_key"],
                    "action_parameters": dict(approval.get("action_parameters") or {}),
                    "reviewer_identifier": reviewer_identifier,
                    "decision_notes": decision_notes,
                    "decided_at": decided_iso,
                },
                "occurred_at": decided_iso,
            },
        )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="incident_events",
            cause_type=type(exc).__name__,
            approval_status=target_status,
            incident_status=str(updated_incident.get("status") or ""),
        ) from None

    try:
        created_audit = AuditLogRepository.create(
            client,
            {
                "event_category": "approval_decision",
                "action": f"approval_{target_status}",
                "outcome": "allowed" if target_status == "approved" else "denied",
                "actor_type": "human",
                "actor_identifier": reviewer_identifier,
                "incident_id": incident_id,
                "approval_id": approval_id,
                "runbook_id": runbook_id,
                "execution_id": None,
                "source_ip": sanitize_ip_address(source_ip),
                "reason": decision_notes or f"Reviewer {reviewer_identifier} {target_status} approval.",
                "metadata": {
                    "simulated": simulated,
                    "action_key": approval["requested_action_key"],
                    "action_parameters": dict(approval.get("action_parameters") or {}),
                    "priority_snapshot": approval["priority_snapshot"],
                    "runbook_version": int(approval["runbook_version"]),
                },
                "occurred_at": decided_iso,
            },
        )
    except Exception as exc:
        raise ApprovalPartialFailureError(
            approval_id=approval_id,
            incident_id=incident_id,
            failed_step="audit_logs",
            cause_type=type(exc).__name__,
            approval_status=target_status,
            incident_status=str(updated_incident.get("status") or ""),
        ) from None

    return {
        "approval": serialize_approval(updated_approval),
        "incident": serialize_incident(updated_incident, service=service, runbook=runbook),
        "event": serialize_incident_event(created_event),
        "audit_log_id": str(created_audit["id"]),
    }


def list_approvals(
    client: Any,
    *,
    incident_id: str | None = None,
    status: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """List approval requests globally or filtered by incident_id / status."""
    resolved_incident_id: str | None = None
    if incident_id is not None:
        incident = IncidentRepository.get_by_id_or_key(client, incident_id)
        if incident is None:
            raise IncidentNotFoundError(f"Incident '{incident_id}' was not found.")
        resolved_incident_id = str(incident["id"])

    rows, total = ApprovalRepository.list_approvals(
        client,
        incident_id=resolved_incident_id,
        status=status,
        limit=limit,
        offset=offset,
    )
    return {
        "items": [serialize_approval(row) for row in rows],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def list_incident_approvals(client: Any, incident_identifier: str) -> dict[str, Any]:
    """List all approval requests belonging to a specific incident."""
    incident = IncidentRepository.get_by_id_or_key(client, incident_identifier)
    if incident is None:
        raise IncidentNotFoundError(f"Incident '{incident_identifier}' was not found.")
    rows = ApprovalRepository.list_by_incident_id(client, str(incident["id"]))
    return {
        "items": [serialize_approval(row) for row in rows],
        "total": len(rows),
        "limit": max(len(rows), 50),
        "offset": 0,
    }
