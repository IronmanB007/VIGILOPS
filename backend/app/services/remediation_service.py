"""
Controlled remediation execution and independent recovery verification service (Phase 4).

Enforces VIGILOPS core invariants:
- No shell execution or arbitrary AI-generated command execution.
- P1 and `human_led_only` incidents are strictly blocked from automated remediation.
- P2 / P3 incidents require a valid, unexpired, unused `approved` approval matching
  incident, runbook, runbook version, action_key, action_parameters, and priority.
- P4 incidents may execute via `p4_auto_approved` ONLY when every runbook and
  per-action allowlist safety guard holds.
- Execution != Recovery: incidents are never marked `resolved` upon action success;
  independent post-action simulated telemetry must pass every runbook verification step.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Callable, NoReturn

from app.db.repositories import (
    ApprovalRepository,
    AuditLogRepository,
    IncidentEventRepository,
    IncidentLifecycleConflictError,
    IncidentRepository,
    RunbookExecutionRepository,
    RunbookRepository,
    ServiceRepository,
    UniqueConstraintViolationError,
)
from app.services.approval_service import (
    ActionValidationError,
    PolicyViolationError,
    _best_effort_denied_audit,
    _is_simulated_incident,
    parse_utc_iso,
    to_utc_iso,
    utc_now,
    validate_allowlisted_action_and_parameters,
)
from app.services.incident_service import (
    IncidentNotFoundError,
    serialize_incident,
    serialize_incident_event,
)
from app.services.policy_service import PriorityDecision, evaluate_incident_policy
from app.services.simulation_service import SIMULATION_AGENT_IDENTIFIER, sanitize_ip_address
from app.services.telemetry_service import generate_post_action_telemetry


class RemediationConflictError(RuntimeError):
    """Raised on resolved incident, active execution, replay, or approval mismatch conflicts."""


class RemediationDependencyError(RuntimeError):
    """Raised when required linked runbook or service records are missing or invalid."""


class RemediationValidationError(ValueError):
    """Raised when resolution/escalation preconditions (e.g. recovery_verified) fail."""


class RemediationPartialFailureError(RuntimeError):
    """Raised when sequential Supabase writes fail mid-remediation after execution creation."""

    def __init__(
        self,
        *,
        incident_id: str,
        execution_id: str | None,
        failed_step: str,
        cause_type: str,
        compensation_attempted: bool = False,
        compensation_succeeded: bool | None = None,
        compensation_errors: list[str] | tuple[str, ...] = (),
        execution_status: str | None = None,
        incident_status: str | None = None,
    ) -> None:
        self.incident_id = incident_id
        self.execution_id = execution_id
        self.failed_step = failed_step
        self.cause_type = cause_type
        self.compensation_attempted = compensation_attempted
        self.compensation_succeeded = compensation_succeeded
        self.compensation_errors = list(compensation_errors)
        self.execution_status = execution_status
        self.incident_status = incident_status
        details_bits: list[str] = []
        if execution_status:
            details_bits.append(f"execution_status={execution_status}")
        if incident_status:
            details_bits.append(f"incident_status={incident_status}")
        if compensation_attempted:
            comp_label = "succeeded" if compensation_succeeded else "failed"
            details_bits.append(f"compensation={comp_label}")
        if self.compensation_errors:
            details_bits.append(f"compensation_errors={'; '.join(self.compensation_errors)}")
        details_suffix = f" [{', '.join(details_bits)}]" if details_bits else ""
        super().__init__(
            f"Remediation sequential write '{failed_step}' failed ({cause_type}) "
            f"for incident '{incident_id}' (execution='{execution_id}'){details_suffix}."
        )


@dataclass(frozen=True, slots=True)
class SimulatedActionOutcome:
    """Deterministic result returned by a simulated allowlisted action handler."""

    succeeded: bool
    summary: str
    details: dict[str, Any]
    error_message: str | None = None


ActionExecutor = Callable[
    [dict[str, Any], dict[str, Any] | None, dict[str, Any], str, dict[str, Any], str],
    SimulatedActionOutcome,
]
TelemetryCollector = Callable[..., dict[str, Any]]


def default_simulated_action_executor(
    incident: dict[str, Any],
    service: dict[str, Any] | None,
    runbook: dict[str, Any],
    action_key: str,
    action_parameters: dict[str, Any],
    execution_mode: str,
) -> SimulatedActionOutcome:
    """
    Execute a bounded, strictly simulated allowlisted remediation handler.

    Zero shell processes or live infrastructure commands are ever invoked.
    """
    service_name = service["name"] if service else str(incident.get("incident_type"))
    mode = action_parameters.get("mode")
    strategy = action_parameters.get("strategy")
    scope = action_parameters.get("target_scope")

    if action_key == "mitigate_test_workload":
        mode_desc = str(mode or "throttle")
        return SimulatedActionOutcome(
            succeeded=True,
            summary=(
                f"[SIMULATED] Applied bounded '{mode_desc}' workload mitigation on {service_name} "
                f"under {runbook['code']} ({execution_mode})."
            ),
            details={
                "simulated": True,
                "action_key": action_key,
                "mode": mode_desc,
                "service_slug": service["slug"] if service else None,
                "execution_mode": execution_mode,
                "operations": [
                    f"Reduced synthetic stress worker concurrency ({mode_desc})",
                    "Drained queued test payload backlog safely",
                ],
            },
        )

    if action_key == "cleanup_simulated_logs":
        target_scope = str(scope or "simulated_diagnostic_logs")
        return SimulatedActionOutcome(
            succeeded=True,
            summary=(
                f"[SIMULATED] Rotated and pruned '{target_scope}' segments on {service_name} "
                f"under {runbook['code']}."
            ),
            details={
                "simulated": True,
                "action_key": action_key,
                "target_scope": target_scope,
                "service_slug": service["slug"] if service else None,
                "execution_mode": execution_mode,
                "operations": [
                    "Archived simulated diagnostic log segments",
                    "Reclaimed simulated scratch volume headroom without touching data tables",
                ],
            },
        )

    if action_key == "mitigate_simulated_traffic":
        shaping_mode = str(mode or "rate_limit_burst")
        return SimulatedActionOutcome(
            succeeded=True,
            summary=(
                f"[SIMULATED] Applied '{shaping_mode}' burst traffic shaping on {service_name} "
                f"under {runbook['code']} ({execution_mode})."
            ),
            details={
                "simulated": True,
                "action_key": action_key,
                "mode": shaping_mode,
                "service_slug": service["slug"] if service else None,
                "execution_mode": execution_mode,
                "operations": [
                    f"Activated bounded simulated shaping policy ({shaping_mode})",
                    "Isolated synthetic burst traffic from checkout path",
                ],
            },
        )

    if action_key == "restart_managed_service":
        restart_strategy = str(strategy or "graceful_restart")
        return SimulatedActionOutcome(
            succeeded=True,
            summary=f"[SIMULATED] Completed '{restart_strategy}' procedure on {service_name}.",
            details={
                "simulated": True,
                "action_key": action_key,
                "strategy": restart_strategy,
                "service_slug": service["slug"] if service else None,
                "execution_mode": execution_mode,
            },
        )

    return SimulatedActionOutcome(
        succeeded=True,
        summary=f"[SIMULATED] Executed allowlisted runbook action '{action_key}' on {service_name}.",
        details={
            "simulated": True,
            "action_key": action_key,
            "action_parameters": action_parameters,
            "execution_mode": execution_mode,
        },
    )


def _compare_metric(actual: Any, operator: str, expected: Any) -> bool:
    if actual is None:
        return False
    if operator in ("==", "!="):
        if isinstance(actual, bool) != isinstance(expected, bool):
            return False if operator == "==" else True
        return (actual == expected) if operator == "==" else (actual != expected)

    if isinstance(actual, bool) or isinstance(expected, bool):
        return False
    try:
        actual_num = float(actual)
        expected_num = float(expected)
    except (TypeError, ValueError):
        return False

    if operator == "<":
        return actual_num < expected_num
    if operator == "<=":
        return actual_num <= expected_num
    if operator == ">":
        return actual_num > expected_num
    if operator == ">=":
        return actual_num >= expected_num
    return False


def evaluate_verification_steps(
    runbook: dict[str, Any],
    verification_metrics: dict[str, Any],
) -> tuple[bool, list[dict[str, Any]], list[dict[str, Any]]]:
    """Evaluate all `runbook.verification_steps` against independent post-action telemetry."""
    steps = runbook.get("verification_steps")
    checks: list[dict[str, Any]] = []

    if isinstance(steps, list) and steps:
        for step in steps:
            if not isinstance(step, dict):
                continue
            metric = str(step.get("metric") or "")
            operator = str(step.get("operator") or "==")
            expected = step.get("threshold")
            label = step.get("label")
            actual = verification_metrics.get(metric)
            passed = _compare_metric(actual, operator, expected)
            checks.append(
                {
                    "metric": metric,
                    "operator": operator,
                    "expected": expected,
                    "actual": actual,
                    "passed": passed,
                    "label": str(label) if label is not None else None,
                }
            )
    else:
        actual_status = verification_metrics.get("service_status")
        passed = actual_status == "operational"
        checks.append(
            {
                "metric": "service_status",
                "operator": "==",
                "expected": "operational",
                "actual": actual_status,
                "passed": passed,
                "label": "Service operational",
            }
        )

    failed_checks = [c for c in checks if not c["passed"]]
    overall_passed = bool(checks) and len(failed_checks) == 0
    return overall_passed, checks, failed_checks


def serialize_execution(row: dict[str, Any]) -> dict[str, Any]:
    """Map a `public.runbook_executions` row to `RunbookExecutionResponse`-compatible dict."""
    return {
        "id": str(row["id"]),
        "incident_id": str(row["incident_id"]),
        "runbook_id": str(row["runbook_id"]),
        "runbook_version": int(row["runbook_version"]),
        "approval_id": str(row["approval_id"]) if row.get("approval_id") else None,
        "execution_mode": row["execution_mode"],
        "action_key": row["action_key"],
        "action_parameters": dict(row.get("action_parameters") or {}),
        "status": row["status"],
        "verification_status": row["verification_status"],
        "triggered_by": row["triggered_by"],
        "target_agent_identifier": row["target_agent_identifier"],
        "execution_result": dict(row.get("execution_result") or {}),
        "verification_result": dict(row.get("verification_result") or {}),
        "rollback_result": dict(row.get("rollback_result") or {}),
        "error_message": row.get("error_message"),
        "queued_at": str(row["queued_at"]),
        "started_at": str(row["started_at"]) if row.get("started_at") else None,
        "completed_at": str(row["completed_at"]) if row.get("completed_at") else None,
        "verified_at": str(row["verified_at"]) if row.get("verified_at") else None,
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def _load_incident_service_and_runbook(
    client: Any,
    incident: dict[str, Any],
) -> tuple[dict[str, Any] | None, dict[str, Any]]:
    service = (
        ServiceRepository.get_by_id(client, str(incident["service_id"]))
        if incident.get("service_id")
        else None
    )
    if incident.get("service_id") and service is None:
        raise RemediationDependencyError("Incident references a missing service record.")
    if not incident.get("matched_runbook_id"):
        raise RemediationDependencyError("Incident has no matched_runbook_id configured.")
    runbook = RunbookRepository.get_by_id(client, str(incident["matched_runbook_id"]))
    if runbook is None:
        raise RemediationDependencyError("Incident matched_runbook_id could not be found.")
    if runbook.get("incident_type") != incident.get("incident_type"):
        raise RemediationDependencyError("Matched runbook incident_type does not match incident type.")
    return service, runbook


def _best_effort_partial_audit(
    client: Any,
    *,
    incident_id: str,
    runbook_id: str,
    approval_id: str | None,
    execution_id: str | None,
    actor_identifier: str,
    source_ip: str | None,
    failed_step: str,
    cause_type: str,
    occurred_at: str,
    compensation: dict[str, Any] | None = None,
) -> None:
    metadata: dict[str, Any] = {"failed_step": failed_step, "cause_type": cause_type}
    reason = f"Sequential database write failed at '{failed_step}' ({cause_type})."
    if compensation is not None:
        metadata["compensation"] = compensation
        if compensation.get("errors"):
            reason += f" Compensation errors: {', '.join(compensation['errors'])}."
        elif compensation.get("attempted"):
            reason += (
                f" Compensation applied (execution={compensation.get('execution_status')}, "
                f"incident={compensation.get('incident_status')})."
            )
    try:
        AuditLogRepository.create(
            client,
            {
                "event_category": "runbook_execution_attempt",
                "action": "remediation_partial_failure",
                "outcome": "error",
                "actor_type": "system",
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
        pass


def _compensate_after_partial_failure(
    client: Any,
    *,
    incident_id: str,
    execution_id: str,
    prior_incident_status: str,
    current_execution: dict[str, Any],
    current_incident: dict[str, Any],
    failed_step: str,
    cause_type: str,
    fallback_completed_dt: datetime,
) -> dict[str, Any]:
    """
    Perform best-effort compensation after a post-execution-creation failure using
    only transitions permitted by `001_initial_schema.sql`.

    - `queued` executions are transitioned to `cancelled` with `completed_at`.
    - `running` executions are transitioned to `failed` with `completed_at` and `error_message`.
    - `succeeded` executions are NEVER compensated; their actual state is preserved honestly.
    - Incidents are kept `recovery_verified=False`, never marked `resolved`, and fault telemetry is untouched.
    """
    compensation_errors: list[str] = []
    attempted = False
    succeeded: bool | None = None

    actual_execution = dict(current_execution)
    try:
        fetched_exec = RunbookExecutionRepository.get_by_id(client, execution_id)
        if fetched_exec is not None:
            actual_execution = fetched_exec
    except Exception as exc:
        compensation_errors.append(f"execution_lookup:{type(exc).__name__}")

    actual_incident = dict(current_incident)
    try:
        fetched_inc = IncidentRepository.get_by_id_or_key(client, incident_id)
        if fetched_inc is not None:
            actual_incident = fetched_inc
    except Exception as exc:
        compensation_errors.append(f"incident_lookup:{type(exc).__name__}")

    exec_status = str(actual_execution.get("status") or "")
    inc_status = str(actual_incident.get("status") or "")

    # Never blindly compensate a succeeded execution; preserve actual state honestly.
    if exec_status == "succeeded":
        return {
            "attempted": False,
            "succeeded": None,
            "errors": compensation_errors,
            "execution_status": exec_status,
            "incident_status": inc_status,
            "preserved_succeeded_execution": True,
        }

    queued_dt = parse_utc_iso(actual_execution.get("queued_at")) or fallback_completed_dt
    started_dt = parse_utc_iso(actual_execution.get("started_at"))
    min_dt = max(dt for dt in (fallback_completed_dt, queued_dt, started_dt) if dt is not None)
    comp_completed_iso = to_utc_iso(min_dt)

    target_incident_status: str | None = None

    if exec_status == "queued":
        attempted = True
        try:
            actual_execution = RunbookExecutionRepository.update_execution(
                client,
                execution_id,
                {
                    "status": "cancelled",
                    "completed_at": comp_completed_iso,
                    "error_message": (
                        f"Cancelled queued execution after partial failure at '{failed_step}' ({cause_type})."
                    ),
                },
                expected_status="queued",
            )
            exec_status = str(actual_execution.get("status") or "cancelled")
        except Exception as exc:
            compensation_errors.append(f"execution_cancel:{type(exc).__name__}")

        if inc_status == "executing":
            target_incident_status = (
                prior_incident_status
                if prior_incident_status not in ("executing", "verifying", "resolved")
                else "triaging"
            )

    elif exec_status == "running":
        attempted = True
        try:
            actual_execution = RunbookExecutionRepository.update_execution(
                client,
                execution_id,
                {
                    "status": "failed",
                    "completed_at": comp_completed_iso,
                    "error_message": (
                        f"Marked running execution failed after partial failure at '{failed_step}' ({cause_type})."
                    ),
                },
                expected_status="running",
            )
            exec_status = str(actual_execution.get("status") or "failed")
        except Exception as exc:
            compensation_errors.append(f"execution_fail:{type(exc).__name__}")

        if inc_status == "executing":
            target_incident_status = "failed"

    elif exec_status in ("failed", "cancelled") and inc_status == "executing":
        attempted = True
        target_incident_status = (
            "failed"
            if exec_status == "failed"
            else (
                prior_incident_status
                if prior_incident_status not in ("executing", "verifying", "resolved")
                else "triaging"
            )
        )

    if target_incident_status is not None:
        try:
            actual_incident = IncidentRepository.update_fields(
                client,
                incident_id,
                {
                    "status": target_incident_status,
                    "recovery_verified": False,
                    "recovery_verified_at": None,
                },
            )
            inc_status = str(actual_incident.get("status") or target_incident_status)
        except Exception as exc:
            compensation_errors.append(f"incident_compensation:{type(exc).__name__}")

    if attempted:
        succeeded = len(compensation_errors) == 0

    return {
        "attempted": attempted,
        "succeeded": succeeded,
        "errors": compensation_errors,
        "execution_status": exec_status,
        "incident_status": inc_status,
        "preserved_succeeded_execution": False,
    }


def execute_incident_remediation(
    client: Any,
    incident_identifier: str,
    *,
    action_key: str,
    action_parameters: dict[str, Any] | None,
    approval_id: str | None,
    triggered_by: str,
    source_ip: str | None = None,
    now: datetime | None = None,
    action_executor: ActionExecutor | None = None,
    telemetry_collector: TelemetryCollector | None = None,
) -> dict[str, Any]:
    """
    Execute an allowlisted simulated remediation action and verify recovery independently.
    """
    base_now = utc_now(now)
    now_iso = to_utc_iso(base_now)

    incident = IncidentRepository.get_by_id_or_key(client, incident_identifier)
    if incident is None:
        raise IncidentNotFoundError(f"Incident '{incident_identifier}' was not found.")

    incident_id = str(incident["id"])
    service, runbook = _load_incident_service_and_runbook(client, incident)
    runbook_id = str(runbook["id"])
    simulated = _is_simulated_incident(incident)

    if incident.get("status") == "resolved":
        reason = f"Incident '{incident['incident_key']}' is already resolved and immutable."
        _best_effort_denied_audit(
            client,
            event_category="runbook_execution_attempt",
            action="remediation_rejected_resolved",
            actor_type="human",
            actor_identifier=triggered_by,
            incident_id=incident_id,
            approval_id=approval_id,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"action_key": action_key, "simulated": simulated},
            occurred_at=now_iso,
        )
        raise RemediationConflictError(reason)

    policy = evaluate_incident_policy(
        PriorityDecision(priority=incident["priority"], rationale="Persisted backend incident priority."),
        runbook,
        action_key,
    )
    if policy.human_led_only:
        reason = (
            f"Incident '{incident['incident_key']}' ({incident['priority']}, runbook {runbook['code']}) "
            "is human_led_only and blocked from automated remediation execution."
        )
        _best_effort_denied_audit(
            client,
            event_category="policy_enforcement",
            action="p1_remediation_blocked",
            actor_type="human",
            actor_identifier=triggered_by,
            incident_id=incident_id,
            approval_id=approval_id,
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
        reason = f"Matched runbook '{runbook['code']}' is inactive and cannot be executed."
        _best_effort_denied_audit(
            client,
            event_category="runbook_execution_attempt",
            action="remediation_rejected_inactive_runbook",
            actor_type="human",
            actor_identifier=triggered_by,
            incident_id=incident_id,
            approval_id=approval_id,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"runbook_code": runbook["code"], "action_key": action_key, "simulated": simulated},
            occurred_at=now_iso,
        )
        raise RemediationConflictError(reason)

    try:
        _, normalized_params = validate_allowlisted_action_and_parameters(
            runbook,
            service,
            action_key,
            action_parameters,
        )
    except ActionValidationError as exc:
        _best_effort_denied_audit(
            client,
            event_category="runbook_execution_attempt",
            action="remediation_action_rejected",
            actor_type="human",
            actor_identifier=triggered_by,
            incident_id=incident_id,
            approval_id=approval_id,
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
            f"Incident '{incident['incident_key']}' already has an active execution "
            f"({active_exec['id']}, status={active_exec['status']})."
        )
        _best_effort_denied_audit(
            client,
            event_category="runbook_execution_attempt",
            action="concurrent_execution_rejected",
            actor_type="human",
            actor_identifier=triggered_by,
            incident_id=incident_id,
            approval_id=approval_id,
            runbook_id=runbook_id,
            execution_id=str(active_exec["id"]),
            source_ip=source_ip,
            reason=reason,
            metadata={"action_key": action_key, "simulated": simulated},
            occurred_at=now_iso,
        )
        raise RemediationConflictError(reason)

    execution_mode: str
    resolved_approval_id: str | None = None

    if approval_id is not None:
        approval = ApprovalRepository.get_by_id(client, approval_id)
        if approval is None:
            reason = f"Approval '{approval_id}' was not found."
            _best_effort_denied_audit(
                client,
                event_category="runbook_execution_attempt",
                action="remediation_approval_missing",
                actor_type="human",
                actor_identifier=triggered_by,
                incident_id=incident_id,
                approval_id=None,
                runbook_id=runbook_id,
                source_ip=source_ip,
                reason=reason,
                metadata={"requested_approval_id": approval_id, "simulated": simulated},
                occurred_at=now_iso,
            )
            raise RemediationConflictError(reason)

        mismatch_reason: str | None = None
        if str(approval["incident_id"]) != incident_id:
            mismatch_reason = f"Approval '{approval_id}' belongs to a different incident."
        elif approval.get("status") != "approved":
            mismatch_reason = f"Approval '{approval_id}' status is '{approval.get('status')}', must be 'approved'."
        elif str(approval["runbook_id"]) != runbook_id:
            mismatch_reason = f"Approval '{approval_id}' does not match incident runbook '{runbook['code']}'."
        elif int(approval["runbook_version"]) != int(runbook["version"]):
            mismatch_reason = (
                f"Approval '{approval_id}' runbook_version ({approval['runbook_version']}) "
                f"does not match active runbook version ({runbook['version']})."
            )
        elif str(approval["requested_action_key"]) != action_key:
            mismatch_reason = (
                f"Approval '{approval_id}' action '{approval['requested_action_key']}' "
                f"does not match requested action '{action_key}'."
            )
        elif dict(approval.get("action_parameters") or {}) != normalized_params:
            mismatch_reason = f"Approval '{approval_id}' action_parameters do not match execution parameters."
        elif str(approval["priority_snapshot"]) != str(incident["priority"]):
            mismatch_reason = (
                f"Approval '{approval_id}' priority_snapshot ({approval['priority_snapshot']}) "
                f"does not match incident priority ({incident['priority']})."
            )
        else:
            expires_dt = parse_utc_iso(approval.get("expires_at"))
            decided_dt = parse_utc_iso(approval.get("decided_at"))
            if expires_dt is not None and decided_dt is not None and decided_dt > expires_dt:
                mismatch_reason = f"Approval '{approval_id}' expired before it was decided."

        if mismatch_reason is not None:
            _best_effort_denied_audit(
                client,
                event_category="runbook_execution_attempt",
                action="remediation_approval_invalid",
                actor_type="human",
                actor_identifier=triggered_by,
                incident_id=incident_id,
                approval_id=approval_id,
                runbook_id=runbook_id,
                source_ip=source_ip,
                reason=mismatch_reason,
                metadata={"action_key": action_key, "simulated": simulated},
                occurred_at=now_iso,
            )
            raise RemediationConflictError(mismatch_reason)

        blocking_exec = RunbookExecutionRepository.get_blocking_for_approval(client, approval_id)
        if blocking_exec is not None:
            reason = (
                f"Approval '{approval_id}' has already been consumed by execution "
                f"'{blocking_exec['id']}' (status={blocking_exec['status']})."
            )
            _best_effort_denied_audit(
                client,
                event_category="runbook_execution_attempt",
                action="approval_replay_blocked",
                actor_type="human",
                actor_identifier=triggered_by,
                incident_id=incident_id,
                approval_id=approval_id,
                runbook_id=runbook_id,
                execution_id=str(blocking_exec["id"]),
                source_ip=source_ip,
                reason=reason,
                metadata={"action_key": action_key, "simulated": simulated},
                occurred_at=now_iso,
            )
            raise RemediationConflictError(reason)

        execution_mode = "human_approved"
        resolved_approval_id = str(approval["id"])
    else:
        if incident["priority"] in ("P2", "P3"):
            reason = (
                f"Priority {incident['priority']} incident '{incident['incident_key']}' requires a valid "
                "approved approval_id before remediation can execute."
            )
            _best_effort_denied_audit(
                client,
                event_category="policy_enforcement",
                action="human_approval_required_denied",
                actor_type="human",
                actor_identifier=triggered_by,
                incident_id=incident_id,
                approval_id=None,
                runbook_id=runbook_id,
                source_ip=source_ip,
                reason=reason,
                metadata={"priority": incident["priority"], "action_key": action_key, "simulated": simulated},
                occurred_at=now_iso,
            )
            raise PolicyViolationError(reason)

        if not policy.auto_execution_permitted:
            reason = (
                f"Incident '{incident['incident_key']}' ({incident['priority']}, runbook {runbook['code']}) "
                "is not eligible for P4 autonomous execution; human approval is required."
            )
            _best_effort_denied_audit(
                client,
                event_category="policy_enforcement",
                action="p4_auto_execution_ineligible_denied",
                actor_type="human",
                actor_identifier=triggered_by,
                incident_id=incident_id,
                approval_id=None,
                runbook_id=runbook_id,
                source_ip=source_ip,
                reason=reason,
                metadata={
                    "priority": incident["priority"],
                    "risk_level": runbook.get("risk_level"),
                    "approval_policy": runbook.get("approval_policy"),
                    "runbook_auto_executable": bool(runbook.get("auto_executable", False)),
                    "action_auto_executable": policy.action_auto_executable,
                    "action_key": action_key,
                    "simulated": simulated,
                },
                occurred_at=now_iso,
            )
            raise PolicyViolationError(reason)

        execution_mode = "p4_auto_approved"

    detected_dt = parse_utc_iso(incident.get("detected_at")) or base_now
    queued_dt = base_now if base_now >= detected_dt else detected_dt
    started_dt = queued_dt + timedelta(milliseconds=1)
    completed_dt = started_dt + timedelta(milliseconds=1)
    verified_dt = completed_dt + timedelta(milliseconds=1)
    resolved_dt = verified_dt + timedelta(milliseconds=1)

    queued_iso = to_utc_iso(queued_dt)
    started_iso = to_utc_iso(started_dt)
    completed_iso = to_utc_iso(completed_dt)
    verified_iso = to_utc_iso(verified_dt)
    resolved_iso = to_utc_iso(resolved_dt)

    target_agent = str(
        (service or {}).get("host_identifier")
        or incident.get("agent_identifier")
        or SIMULATION_AGENT_IDENTIFIER
    )
    actor_type = "system" if execution_mode == "p4_auto_approved" else "human"
    created_events: list[dict[str, Any]] = []

    try:
        created_execution = RunbookExecutionRepository.create(
            client,
            {
                "incident_id": incident_id,
                "runbook_id": runbook_id,
                "runbook_version": int(runbook["version"]),
                "approval_id": resolved_approval_id,
                "execution_mode": execution_mode,
                "action_key": action_key,
                "action_parameters": normalized_params,
                "status": "queued",
                "verification_status": "unverified",
                "triggered_by": triggered_by,
                "target_agent_identifier": target_agent,
                "execution_result": {},
                "verification_result": {},
                "rollback_result": {},
                "error_message": None,
                "queued_at": queued_iso,
                "started_at": None,
                "completed_at": None,
                "verified_at": None,
            },
        )
    except UniqueConstraintViolationError as exc:
        reason = (
            f"Duplicate execution or approval replay blocked by database idempotency guard "
            f"for incident '{incident['incident_key']}'."
        )
        _best_effort_denied_audit(
            client,
            event_category="runbook_execution_attempt",
            action="execution_idempotency_conflict",
            actor_type=actor_type,
            actor_identifier=triggered_by,
            incident_id=incident_id,
            approval_id=resolved_approval_id,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={
                "action_key": action_key,
                "execution_mode": execution_mode,
                "simulated": simulated,
                "constraint_name": exc.constraint_name,
            },
            occurred_at=queued_iso,
        )
        raise RemediationConflictError(reason) from None

    execution_id = str(created_execution["id"])
    prior_incident_status = str(incident.get("status") or "triaging")
    current_execution = created_execution
    current_incident = incident

    def _raise_partial_failure(*, failed_step: str, exc: Exception, occurred_at: str) -> NoReturn:
        cause = type(exc).__name__
        comp = _compensate_after_partial_failure(
            client,
            incident_id=incident_id,
            execution_id=execution_id,
            prior_incident_status=prior_incident_status,
            current_execution=current_execution,
            current_incident=current_incident,
            failed_step=failed_step,
            cause_type=cause,
            fallback_completed_dt=completed_dt,
        )
        _best_effort_partial_audit(
            client,
            incident_id=incident_id,
            runbook_id=runbook_id,
            approval_id=resolved_approval_id,
            execution_id=execution_id,
            actor_identifier=triggered_by,
            source_ip=source_ip,
            failed_step=failed_step,
            cause_type=cause,
            occurred_at=occurred_at,
            compensation=comp,
        )
        raise RemediationPartialFailureError(
            incident_id=incident_id,
            execution_id=execution_id,
            failed_step=failed_step,
            cause_type=cause,
            compensation_attempted=bool(comp["attempted"]),
            compensation_succeeded=comp["succeeded"],
            compensation_errors=list(comp["errors"]),
            execution_status=comp["execution_status"],
            incident_status=comp["incident_status"],
        ) from None

    try:
        current_incident = IncidentRepository.update_fields(
            client,
            incident_id,
            {
                "status": "executing",
                "recovery_verified": False,
                "recovery_verified_at": None,
            },
        )
    except Exception as exc:
        _raise_partial_failure(failed_step="incidents_executing", exc=exc, occurred_at=started_iso)

    try:
        current_execution = RunbookExecutionRepository.update_execution(
            client,
            execution_id,
            {"status": "running", "started_at": started_iso},
            expected_status="queued",
        )
    except Exception as exc:
        _raise_partial_failure(failed_step="runbook_executions_running", exc=exc, occurred_at=started_iso)

    try:
        start_event = IncidentEventRepository.create(
            client,
            {
                "incident_id": incident_id,
                "event_type": "execution_started",
                "actor_type": actor_type,
                "actor_identifier": triggered_by,
                "summary": (
                    f"[SIMULATED] Started allowlisted action '{action_key}' ({execution_mode}) "
                    f"under runbook {runbook['code']}."
                ),
                "details": {
                    "simulated": simulated,
                    "execution_id": execution_id,
                    "approval_id": resolved_approval_id,
                    "execution_mode": execution_mode,
                    "action_key": action_key,
                    "action_parameters": normalized_params,
                    "runbook_code": runbook["code"],
                    "runbook_version": int(runbook["version"]),
                },
                "occurred_at": started_iso,
            },
        )
        created_events.append(start_event)
        AuditLogRepository.create(
            client,
            {
                "event_category": "runbook_execution_attempt",
                "action": "remediation_execution_started",
                "outcome": "allowed",
                "actor_type": actor_type,
                "actor_identifier": triggered_by,
                "incident_id": incident_id,
                "approval_id": resolved_approval_id,
                "runbook_id": runbook_id,
                "execution_id": execution_id,
                "source_ip": sanitize_ip_address(source_ip),
                "reason": policy.rationale,
                "metadata": {
                    "simulated": simulated,
                    "execution_mode": execution_mode,
                    "action_key": action_key,
                    "action_parameters": normalized_params,
                    "priority": incident["priority"],
                },
                "occurred_at": started_iso,
            },
        )
    except Exception as exc:
        _raise_partial_failure(failed_step="execution_started_log", exc=exc, occurred_at=started_iso)

    executor = action_executor or default_simulated_action_executor
    try:
        outcome = executor(incident, service, runbook, action_key, normalized_params, execution_mode)
    except Exception as exc:
        outcome = SimulatedActionOutcome(
            succeeded=False,
            summary=f"[SIMULATED] Action '{action_key}' raised an execution failure ({type(exc).__name__}).",
            details={"simulated": simulated, "action_key": action_key, "exception_type": type(exc).__name__},
            error_message=str(exc) or f"Simulated action '{action_key}' failed ({type(exc).__name__}).",
        )

    if not outcome.succeeded:
        err_msg = outcome.error_message or f"Simulated action '{action_key}' failed."
        try:
            current_execution = RunbookExecutionRepository.update_execution(
                client,
                execution_id,
                {
                    "status": "failed",
                    "completed_at": completed_iso,
                    "execution_result": dict(outcome.details),
                    "error_message": err_msg,
                },
                expected_status="running",
            )
            current_incident = IncidentRepository.update_fields(
                client,
                incident_id,
                {
                    "status": "failed",
                    "recovery_verified": False,
                    "recovery_verified_at": None,
                },
            )
            fail_event = IncidentEventRepository.create(
                client,
                {
                    "incident_id": incident_id,
                    "event_type": "execution_completed",
                    "actor_type": actor_type,
                    "actor_identifier": triggered_by,
                    "summary": outcome.summary,
                    "details": {
                        "simulated": simulated,
                        "execution_id": execution_id,
                        "status": "failed",
                        "error_message": err_msg,
                    },
                    "occurred_at": completed_iso,
                },
            )
            created_events.append(fail_event)
            esc_event = IncidentEventRepository.create(
                client,
                {
                    "incident_id": incident_id,
                    "event_type": "escalation",
                    "actor_type": "system",
                    "actor_identifier": SIMULATION_AGENT_IDENTIFIER,
                    "summary": (
                        f"Incident {incident['incident_key']} marked failed after simulated action "
                        f"'{action_key}' did not complete; manual operator follow-up required."
                    ),
                    "details": {
                        "simulated": simulated,
                        "execution_id": execution_id,
                        "rollback_steps": list(runbook.get("rollback_steps") or []),
                    },
                    "occurred_at": completed_iso,
                },
            )
            created_events.append(esc_event)
            final_audit = AuditLogRepository.create(
                client,
                {
                    "event_category": "runbook_execution_attempt",
                    "action": "remediation_execution_failed",
                    "outcome": "failed",
                    "actor_type": actor_type,
                    "actor_identifier": triggered_by,
                    "incident_id": incident_id,
                    "approval_id": resolved_approval_id,
                    "runbook_id": runbook_id,
                    "execution_id": execution_id,
                    "source_ip": sanitize_ip_address(source_ip),
                    "reason": err_msg,
                    "metadata": {
                        "simulated": simulated,
                        "execution_mode": execution_mode,
                        "action_key": action_key,
                    },
                    "occurred_at": completed_iso,
                },
            )
        except Exception as exc:
            _raise_partial_failure(
                failed_step="execution_failure_persistence",
                exc=exc,
                occurred_at=completed_iso,
            )

        return {
            "simulated": simulated,
            "incident": serialize_incident(current_incident, service=service, runbook=runbook),
            "execution": serialize_execution(current_execution),
            "verification": None,
            "recovered": False,
            "events": [serialize_incident_event(ev) for ev in created_events],
            "audit_log_id": str(final_audit["id"]),
        }

    # Action succeeded -> record completed execution & transition incident to `verifying`
    try:
        current_execution = RunbookExecutionRepository.update_execution(
            client,
            execution_id,
            {
                "status": "succeeded",
                "completed_at": completed_iso,
                "execution_result": dict(outcome.details),
            },
            expected_status="running",
        )
        current_incident = IncidentRepository.update_fields(
            client,
            incident_id,
            {
                "status": "verifying",
                "recovery_verified": False,
                "recovery_verified_at": None,
            },
        )
        completed_event = IncidentEventRepository.create(
            client,
            {
                "incident_id": incident_id,
                "event_type": "execution_completed",
                "actor_type": actor_type,
                "actor_identifier": triggered_by,
                "summary": outcome.summary,
                "details": {
                    "simulated": simulated,
                    "execution_id": execution_id,
                    "status": "succeeded",
                    "execution_result": dict(outcome.details),
                },
                "occurred_at": completed_iso,
            },
        )
        created_events.append(completed_event)
    except Exception as exc:
        _raise_partial_failure(
            failed_step="execution_completed_persistence",
            exc=exc,
            occurred_at=completed_iso,
        )

    # Independent post-action telemetry collection & verification against runbook criteria.
    try:
        prior_evidence = dict(current_incident.get("telemetry_evidence") or {})
        prior_series = list(prior_evidence.get("telemetry_series") or [])
        prior_logs = list(prior_evidence.get("logs") or [])
        collector = telemetry_collector or generate_post_action_telemetry
        service_slug = service["slug"] if service else str(prior_evidence.get("service_slug") or "")
        service_name = service["name"] if service else service_slug

        post_telemetry = collector(
            scenario_key=incident["incident_type"],
            service_slug=service_slug,
            service_name=service_name,
            incident_key=incident["incident_key"],
            action_key=action_key,
            prior_series=prior_series,
            verified_at=verified_dt,
            recovered=True,
        )
        verification_metrics = dict(post_telemetry.get("verification_metrics") or {})
        post_action_metrics = dict(post_telemetry.get("post_action_metrics") or {})
        verification_passed, checks, failed_checks = evaluate_verification_steps(
            runbook,
            verification_metrics,
        )
        rollback_steps = [str(step) for step in (runbook.get("rollback_steps") or [])]

        updated_evidence = dict(prior_evidence)
        updated_evidence["telemetry_series"] = prior_series + list(post_telemetry.get("appended_series") or [])
        updated_evidence["logs"] = prior_logs + list(post_telemetry.get("appended_logs") or [])
        updated_evidence["post_action_metrics"] = post_action_metrics
        updated_evidence["last_verification_at"] = verified_iso

        verification_summary = {
            "simulated": simulated,
            "passed": verification_passed,
            "checks": checks,
            "failed_checks": failed_checks,
            "post_action_metrics": post_action_metrics,
            "rollback_steps": rollback_steps if not verification_passed else [],
            "verified_at": verified_iso,
        }
    except Exception as exc:
        _raise_partial_failure(
            failed_step="post_action_telemetry_collection",
            exc=exc,
            occurred_at=verified_iso,
        )

    try:
        current_execution = RunbookExecutionRepository.update_execution(
            client,
            execution_id,
            {
                "verification_status": "passed" if verification_passed else "failed",
                "verified_at": verified_iso,
                "verification_result": verification_summary,
            },
        )
    except Exception as exc:
        _raise_partial_failure(
            failed_step="verification_result_persistence",
            exc=exc,
            occurred_at=verified_iso,
        )

    if verification_passed:
        resolution_notes = (
            f"[SIMULATED] Controlled remediation '{action_key}' ({execution_mode}) succeeded and passed "
            f"all {len(checks)} post-action recovery verification checks under {runbook['code']}."
        )
        try:
            current_incident = IncidentRepository.update_fields(
                client,
                incident_id,
                {
                    "status": "resolved",
                    "recovery_verified": True,
                    "recovery_verified_at": verified_iso,
                    "resolved_at": resolved_iso,
                    "resolution_notes": resolution_notes,
                    "telemetry_evidence": updated_evidence,
                },
            )
            verify_event = IncidentEventRepository.create(
                client,
                {
                    "incident_id": incident_id,
                    "event_type": "verification",
                    "actor_type": "system",
                    "actor_identifier": SIMULATION_AGENT_IDENTIFIER,
                    "summary": (
                        f"[SIMULATED] Independent post-action telemetry passed all {len(checks)} "
                        f"verification criteria for {runbook['code']}."
                    ),
                    "details": {
                        "simulated": simulated,
                        "execution_id": execution_id,
                        "verification_status": "passed",
                        "checks": checks,
                    },
                    "occurred_at": verified_iso,
                },
            )
            created_events.append(verify_event)
            resolve_event = IncidentEventRepository.create(
                client,
                {
                    "incident_id": incident_id,
                    "event_type": "resolution",
                    "actor_type": actor_type,
                    "actor_identifier": triggered_by,
                    "summary": f"Incident {incident['incident_key']} resolved after verified recovery.",
                    "details": {
                        "simulated": simulated,
                        "execution_id": execution_id,
                        "recovery_verified_at": verified_iso,
                        "resolved_at": resolved_iso,
                    },
                    "occurred_at": resolved_iso,
                },
            )
            created_events.append(resolve_event)
            final_audit = AuditLogRepository.create(
                client,
                {
                    "event_category": "runbook_execution_attempt",
                    "action": "remediation_verified_and_resolved",
                    "outcome": "succeeded",
                    "actor_type": actor_type,
                    "actor_identifier": triggered_by,
                    "incident_id": incident_id,
                    "approval_id": resolved_approval_id,
                    "runbook_id": runbook_id,
                    "execution_id": execution_id,
                    "source_ip": sanitize_ip_address(source_ip),
                    "reason": resolution_notes,
                    "metadata": {
                        "simulated": simulated,
                        "execution_mode": execution_mode,
                        "action_key": action_key,
                        "checks_passed": len(checks),
                    },
                    "occurred_at": resolved_iso,
                },
            )
        except Exception as exc:
            _raise_partial_failure(
                failed_step="incident_resolution_persistence",
                exc=exc,
                occurred_at=resolved_iso,
            )
    else:
        failed_labels = ", ".join(str(c.get("metric")) for c in failed_checks)
        escalation_reason = (
            f"Simulated action '{action_key}' completed, but independent post-action telemetry failed "
            f"verification checks ({failed_labels}); incident escalated instead of resolved."
        )
        try:
            current_incident = IncidentRepository.update_fields(
                client,
                incident_id,
                {
                    "status": "escalated",
                    "recovery_verified": False,
                    "recovery_verified_at": None,
                    "telemetry_evidence": updated_evidence,
                },
            )
            verify_event = IncidentEventRepository.create(
                client,
                {
                    "incident_id": incident_id,
                    "event_type": "verification",
                    "actor_type": "system",
                    "actor_identifier": SIMULATION_AGENT_IDENTIFIER,
                    "summary": (
                        f"[SIMULATED] Post-action recovery verification FAILED ({failed_labels})."
                    ),
                    "details": {
                        "simulated": simulated,
                        "execution_id": execution_id,
                        "verification_status": "failed",
                        "checks": checks,
                        "failed_checks": failed_checks,
                    },
                    "occurred_at": verified_iso,
                },
            )
            created_events.append(verify_event)
            esc_event = IncidentEventRepository.create(
                client,
                {
                    "incident_id": incident_id,
                    "event_type": "escalation",
                    "actor_type": "system",
                    "actor_identifier": SIMULATION_AGENT_IDENTIFIER,
                    "summary": escalation_reason,
                    "details": {
                        "simulated": simulated,
                        "execution_id": execution_id,
                        "rollback_steps": rollback_steps,
                    },
                    "occurred_at": verified_iso,
                },
            )
            created_events.append(esc_event)
            final_audit = AuditLogRepository.create(
                client,
                {
                    "event_category": "incident_escalation",
                    "action": "remediation_verification_failed_escalated",
                    "outcome": "failed",
                    "actor_type": "system",
                    "actor_identifier": SIMULATION_AGENT_IDENTIFIER,
                    "incident_id": incident_id,
                    "approval_id": resolved_approval_id,
                    "runbook_id": runbook_id,
                    "execution_id": execution_id,
                    "source_ip": sanitize_ip_address(source_ip),
                    "reason": escalation_reason,
                    "metadata": {
                        "simulated": simulated,
                        "execution_mode": execution_mode,
                        "action_key": action_key,
                        "failed_checks": failed_checks,
                    },
                    "occurred_at": verified_iso,
                },
            )
        except Exception as exc:
            _raise_partial_failure(
                failed_step="verification_failure_escalation_persistence",
                exc=exc,
                occurred_at=verified_iso,
            )

    return {
        "simulated": simulated,
        "incident": serialize_incident(current_incident, service=service, runbook=runbook),
        "execution": serialize_execution(current_execution),
        "verification": verification_summary,
        "recovered": verification_passed,
        "events": [serialize_incident_event(ev) for ev in created_events],
        "audit_log_id": str(final_audit["id"]),
    }


def list_incident_executions(client: Any, incident_identifier: str) -> dict[str, Any]:
    """List chronological runbook execution records for an incident."""
    incident = IncidentRepository.get_by_id_or_key(client, incident_identifier)
    if incident is None:
        raise IncidentNotFoundError(f"Incident '{incident_identifier}' was not found.")
    rows = RunbookExecutionRepository.list_by_incident_id(client, str(incident["id"]))
    return {
        "incident_id": str(incident["id"]),
        "items": [serialize_execution(row) for row in rows],
        "total": len(rows),
    }


def resolve_incident_manually(
    client: Any,
    incident_identifier: str,
    *,
    resolved_by: str,
    recovery_verified: bool,
    resolution_notes: str,
    source_ip: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Resolve an incident manually after confirming recovery_verified and safety checks."""
    now_dt = utc_now(now)
    now_iso = to_utc_iso(now_dt)

    incident = IncidentRepository.get_by_id_or_key(client, incident_identifier)
    if incident is None:
        raise IncidentNotFoundError(f"Incident '{incident_identifier}' was not found.")

    incident_id = str(incident["id"])
    service, runbook = _load_incident_service_and_runbook(client, incident)
    runbook_id = str(runbook["id"])
    simulated = _is_simulated_incident(incident)

    if incident.get("status") == "resolved":
        raise RemediationConflictError(f"Incident '{incident['incident_key']}' is already resolved.")

    if not recovery_verified:
        reason = "Manual incident resolution requires recovery_verified=true."
        _best_effort_denied_audit(
            client,
            event_category="policy_enforcement",
            action="manual_resolution_rejected_unverified",
            actor_type="human",
            actor_identifier=resolved_by,
            incident_id=incident_id,
            approval_id=None,
            runbook_id=runbook_id,
            source_ip=source_ip,
            reason=reason,
            metadata={"simulated": simulated},
            occurred_at=now_iso,
        )
        raise RemediationValidationError(reason)

    cleaned_notes = resolution_notes.strip()
    if len(cleaned_notes) < 10:
        raise RemediationValidationError("resolution_notes must be at least 10 non-whitespace characters.")

    executions = RunbookExecutionRepository.list_by_incident_id(client, incident_id)
    for row in executions:
        if row.get("status") in ("queued", "running"):
            raise RemediationConflictError(
                f"Cannot resolve incident '{incident['incident_key']}' while execution '{row['id']}' is {row['status']}."
            )
        if row.get("status") == "succeeded" and row.get("verification_status") == "unverified":
            raise RemediationConflictError(
                f"Cannot resolve incident '{incident['incident_key']}' while succeeded execution '{row['id']}' is unverified."
            )

    detected_dt = parse_utc_iso(incident.get("detected_at")) or now_dt
    verified_dt = now_dt if now_dt >= detected_dt else detected_dt
    resolved_dt = verified_dt + timedelta(milliseconds=1)
    verified_iso = to_utc_iso(verified_dt)
    resolved_iso = to_utc_iso(resolved_dt)

    try:
        updated_incident = IncidentRepository.update_fields(
            client,
            incident_id,
            {
                "status": "resolved",
                "recovery_verified": True,
                "recovery_verified_at": verified_iso,
                "resolved_at": resolved_iso,
                "resolution_notes": cleaned_notes,
            },
        )
    except IncidentLifecycleConflictError as exc:
        raise RemediationConflictError(str(exc)) from None

    try:
        resolve_event = IncidentEventRepository.create(
            client,
            {
                "incident_id": incident_id,
                "event_type": "resolution",
                "actor_type": "human",
                "actor_identifier": resolved_by,
                "summary": f"Incident {incident['incident_key']} manually resolved by {resolved_by}.",
                "details": {
                    "simulated": simulated,
                    "manual_resolution": True,
                    "priority": incident["priority"],
                    "recovery_verified_at": verified_iso,
                    "resolved_at": resolved_iso,
                    "resolution_notes": cleaned_notes,
                },
                "occurred_at": resolved_iso,
            },
        )
        audit_row = AuditLogRepository.create(
            client,
            {
                "event_category": "policy_enforcement",
                "action": "incident_resolved_manually",
                "outcome": "succeeded",
                "actor_type": "human",
                "actor_identifier": resolved_by,
                "incident_id": incident_id,
                "approval_id": None,
                "runbook_id": runbook_id,
                "execution_id": None,
                "source_ip": sanitize_ip_address(source_ip),
                "reason": cleaned_notes,
                "metadata": {"simulated": simulated, "priority": incident["priority"]},
                "occurred_at": resolved_iso,
            },
        )
    except Exception as exc:
        raise RemediationPartialFailureError(
            incident_id=incident_id,
            execution_id=None,
            failed_step="manual_resolution_audit",
            cause_type=type(exc).__name__,
        ) from None

    return {
        "incident": serialize_incident(updated_incident, service=service, runbook=runbook),
        "events": [serialize_incident_event(resolve_event)],
        "audit_log_id": str(audit_row["id"]),
    }


def escalate_incident(
    client: Any,
    incident_identifier: str,
    *,
    escalated_by: str,
    reason: str,
    source_ip: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Explicitly escalate an unresolved incident to human-led / on-call engineering."""
    now_dt = utc_now(now)
    now_iso = to_utc_iso(now_dt)

    incident = IncidentRepository.get_by_id_or_key(client, incident_identifier)
    if incident is None:
        raise IncidentNotFoundError(f"Incident '{incident_identifier}' was not found.")

    incident_id = str(incident["id"])
    service, runbook = _load_incident_service_and_runbook(client, incident)
    runbook_id = str(runbook["id"])
    simulated = _is_simulated_incident(incident)

    if incident.get("status") == "resolved":
        raise RemediationConflictError(f"Incident '{incident['incident_key']}' is already resolved.")

    active_exec = RunbookExecutionRepository.get_active_for_incident(client, incident_id)
    if active_exec is not None:
        raise RemediationConflictError(
            f"Cannot escalate incident '{incident['incident_key']}' while execution '{active_exec['id']}' is {active_exec['status']}."
        )

    cleaned_reason = reason.strip()
    try:
        updated_incident = IncidentRepository.update_fields(
            client,
            incident_id,
            {
                "status": "escalated",
                "recovery_verified": False,
                "recovery_verified_at": None,
            },
        )
    except IncidentLifecycleConflictError as exc:
        raise RemediationConflictError(str(exc)) from None

    try:
        esc_event = IncidentEventRepository.create(
            client,
            {
                "incident_id": incident_id,
                "event_type": "escalation",
                "actor_type": "human",
                "actor_identifier": escalated_by,
                "summary": f"Incident {incident['incident_key']} escalated by {escalated_by}: {cleaned_reason}",
                "details": {
                    "simulated": simulated,
                    "priority": incident["priority"],
                    "reason": cleaned_reason,
                },
                "occurred_at": now_iso,
            },
        )
        audit_row = AuditLogRepository.create(
            client,
            {
                "event_category": "incident_escalation",
                "action": "incident_escalated_by_operator",
                "outcome": "succeeded",
                "actor_type": "human",
                "actor_identifier": escalated_by,
                "incident_id": incident_id,
                "approval_id": None,
                "runbook_id": runbook_id,
                "execution_id": None,
                "source_ip": sanitize_ip_address(source_ip),
                "reason": cleaned_reason,
                "metadata": {"simulated": simulated, "priority": incident["priority"]},
                "occurred_at": now_iso,
            },
        )
    except Exception as exc:
        raise RemediationPartialFailureError(
            incident_id=incident_id,
            execution_id=None,
            failed_step="incident_escalation_audit",
            cause_type=type(exc).__name__,
        ) from None

    return {
        "incident": serialize_incident(updated_incident, service=service, runbook=runbook),
        "events": [serialize_incident_event(esc_event)],
        "audit_log_id": str(audit_row["id"]),
    }
