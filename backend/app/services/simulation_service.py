"""
Controlled backend simulation launch orchestrator for VIGILOPS.

Handles:
1. Validating one of the 5 MVP scenarios.
2. Resolving the authoritative seeded service and active runbook from Supabase.
3. Generating deterministic simulated fault telemetry.
4. Calculating incident priority and enforcing backend safety policies.
5. Persisting a distinct simulated incident, `incident_events` detection entry,
   and `audit_logs` policy evaluation entry in Supabase.

Note on sequential writes:
   Supabase PostgREST executes each table insert as an independent HTTP request
   rather than a multi-table SQL transaction. If `incident_events` or
   `audit_logs` fails after `incidents` succeeds, `SimulationPartialFailureError`
   is raised with the exact partial persistence state instead of silently
   claiming a complete launch.
"""

from dataclasses import asdict
from datetime import datetime, timezone
import ipaddress
from typing import Any
from uuid import uuid4

from app.db.repositories import (
    AuditLogRepository,
    IncidentEventRepository,
    IncidentRepository,
    RunbookRepository,
    ServiceRepository,
)
from app.services.incident_service import (
    serialize_incident,
    serialize_incident_event,
    serialize_runbook_summary,
    serialize_service_summary,
)
from app.services.policy_service import (
    calculate_incident_priority,
    evaluate_incident_policy,
)
from app.services.scenarios import get_scenario_definition
from app.services.telemetry_service import generate_simulated_telemetry

SIMULATION_AGENT_IDENTIFIER = "vigilops-simulation-engine"


class SimulationDependencyError(RuntimeError):
    """Raised when required seeded service/runbook records are missing or invalid."""


class SimulationPartialFailureError(RuntimeError):
    """
    Raised when `incidents` creation succeeds but a subsequent sequential write
    (`incident_events` or `audit_logs`) fails.
    """

    def __init__(
        self,
        *,
        incident_id: str,
        incident_key: str,
        event_created: bool,
        audit_logged: bool,
        failed_step: str,
        cause_type: str,
    ) -> None:
        self.incident_id = incident_id
        self.incident_key = incident_key
        self.event_created = event_created
        self.audit_logged = audit_logged
        self.failed_step = failed_step
        self.cause_type = cause_type
        super().__init__(
            f"Incident '{incident_key}' was created, but sequential write '{failed_step}' failed ({cause_type})."
        )


def sanitize_ip_address(raw_ip: str | None) -> str | None:
    """Return a valid IPv4/IPv6 string for PostgreSQL INET, or None."""
    if not raw_ip:
        return None
    candidate = raw_ip.split(",")[0].strip()
    try:
        return str(ipaddress.ip_address(candidate))
    except ValueError:
        return None


def generate_simulation_identifiers(now: datetime) -> tuple[str, str]:
    """Generate distinct per-launch `simulation_id` and `incident_key` values."""
    utc_now = now.astimezone(timezone.utc)
    stamp = utc_now.strftime("%Y%m%d%H%M%S")
    suffix = uuid4().hex[:6].upper()
    return f"SIM-{stamp}-{suffix}", f"INC-SIM-{stamp}-{suffix}"


def launch_simulation(
    client: Any,
    scenario_key: str,
    *,
    source_ip: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    """
    Launch a controlled simulation for one of the 5 MVP scenarios and persist it.
    """
    scenario = get_scenario_definition(scenario_key)

    service = ServiceRepository.get_active_by_slug(client, scenario.affected_service_slug)
    if service is None:
        raise SimulationDependencyError(
            f"Seeded active service '{scenario.affected_service_slug}' was not found in Supabase."
        )

    runbook = RunbookRepository.get_active_by_code(client, scenario.runbook_code)
    if runbook is None:
        raise SimulationDependencyError(
            f"Seeded active runbook '{scenario.runbook_code}' was not found in Supabase."
        )

    if runbook.get("incident_type") != scenario.scenario_key:
        raise SimulationDependencyError(
            f"Runbook '{scenario.runbook_code}' incident_type mismatch."
        )

    started_at = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    started_iso = started_at.isoformat().replace("+00:00", "Z")
    simulation_id, incident_key = generate_simulation_identifiers(started_at)

    telemetry_bundle = generate_simulated_telemetry(
        scenario_key=scenario.scenario_key,
        service_slug=service["slug"],
        service_name=service["name"],
        incident_key=incident_key,
        simulation_id=simulation_id,
        started_at=started_at,
    )
    fault_snapshot = telemetry_bundle["fault_snapshot"]

    priority_decision = calculate_incident_priority(scenario.scenario_key, fault_snapshot)
    policy = evaluate_incident_policy(priority_decision, runbook, scenario.action_key)

    if not policy.action_allowlisted:
        raise SimulationDependencyError(
            f"Runbook '{scenario.runbook_code}' does not allowlist action '{scenario.action_key}'."
        )

    telemetry_evidence = {
        "simulated": True,
        "source_label": "SIMULATED_TELEMETRY",
        "simulation_id": simulation_id,
        "scenario_code": scenario.code,
        "scenario_key": scenario.scenario_key,
        "service_slug": service["slug"],
        "service_environment": service["environment"],
        "runbook_code": runbook["code"],
        "runbook_version": int(runbook["version"]),
        "recommended_action_key": scenario.action_key,
        "policy_mode": policy.effective_mode,
        "requires_human_approval": policy.requires_human_approval,
        "auto_execution_permitted": policy.auto_execution_permitted,
        "baseline_metrics": telemetry_bundle["baseline_metrics"],
        "fault_metrics": telemetry_bundle["fault_metrics"],
        "telemetry_series": telemetry_bundle["telemetry_series"],
        "evidence_points": telemetry_bundle["evidence_points"],
        "logs": telemetry_bundle["logs"],
    }

    ai_analysis_placeholder = {
        "simulated": True,
        "status": "not_connected",
        "advisory_only": True,
        "summary": (
            "Gemini AI analysis is not connected in Phase 2. "
            "Priority and policy classification were derived deterministically by the backend."
        ),
        "priority_rationale": policy.rationale,
    }

    incident_payload = {
        "incident_key": incident_key,
        "title": f"[SIMULATED] {scenario.title}",
        "description": scenario.description,
        "incident_type": scenario.scenario_key,
        "priority": policy.priority,
        "status": "detected",
        "source_type": "simulation",
        "agent_identifier": SIMULATION_AGENT_IDENTIFIER,
        "service_id": str(service["id"]),
        "matched_runbook_id": str(runbook["id"]),
        "telemetry_evidence": telemetry_evidence,
        "ai_analysis": ai_analysis_placeholder,
        "ai_recommendations": [],
        "recovery_verified": False,
        "recovery_verified_at": None,
        "resolution_notes": None,
        "detected_at": started_iso,
        "resolved_at": None,
    }

    created_incident = IncidentRepository.create(client, incident_payload)
    created_incident_id = str(created_incident["id"])

    event_payload = {
        "incident_id": created_incident_id,
        "event_type": "detection",
        "actor_type": "system",
        "actor_identifier": SIMULATION_AGENT_IDENTIFIER,
        "summary": (
            f"[SIMULATED] Incident {incident_key} detected for {scenario.scenario_key} on "
            f"{service['name']} ({policy.priority}, runbook {runbook['code']})."
        ),
        "details": {
            "simulated": True,
            "simulation_id": simulation_id,
            "scenario_key": scenario.scenario_key,
            "service_slug": service["slug"],
            "runbook_code": runbook["code"],
            "priority": policy.priority,
            "effective_policy_mode": policy.effective_mode,
            "human_led_only": policy.human_led_only,
            "requires_human_approval": policy.requires_human_approval,
            "auto_execution_permitted": policy.auto_execution_permitted,
        },
        "occurred_at": started_iso,
    }

    try:
        created_event = IncidentEventRepository.create(client, event_payload)
    except Exception as exc:
        raise SimulationPartialFailureError(
            incident_id=created_incident_id,
            incident_key=incident_key,
            event_created=False,
            audit_logged=False,
            failed_step="incident_events",
            cause_type=type(exc).__name__,
        ) from None

    audit_payload = {
        "event_category": "policy_enforcement",
        "action": "simulation_launch_detected",
        "outcome": "succeeded",
        "actor_type": "system",
        "actor_identifier": SIMULATION_AGENT_IDENTIFIER,
        "incident_id": created_incident_id,
        "approval_id": None,
        "runbook_id": str(runbook["id"]),
        "execution_id": None,
        "source_ip": sanitize_ip_address(source_ip),
        "reason": policy.rationale,
        "metadata": {
            "simulated": True,
            "simulation_id": simulation_id,
            "incident_key": incident_key,
            "scenario_key": scenario.scenario_key,
            "service_slug": service["slug"],
            "runbook_code": runbook["code"],
            "priority": policy.priority,
            "effective_mode": policy.effective_mode,
            "human_led_only": policy.human_led_only,
            "requires_human_approval": policy.requires_human_approval,
            "auto_execution_permitted": policy.auto_execution_permitted,
        },
        "occurred_at": started_iso,
    }

    try:
        created_audit = AuditLogRepository.create(client, audit_payload)
    except Exception as exc:
        raise SimulationPartialFailureError(
            incident_id=created_incident_id,
            incident_key=incident_key,
            event_created=True,
            audit_logged=False,
            failed_step="audit_logs",
            cause_type=type(exc).__name__,
        ) from None

    return {
        "simulated": True,
        "simulation_id": simulation_id,
        "incident": serialize_incident(created_incident, service=service, runbook=runbook),
        "service": serialize_service_summary(service),
        "runbook": serialize_runbook_summary(runbook),
        "policy": asdict(policy),
        "telemetry": {
            "simulated": True,
            "source_label": "SIMULATED_TELEMETRY",
            "simulation_id": simulation_id,
            "baseline_metrics": telemetry_bundle["baseline_metrics"],
            "fault_metrics": telemetry_bundle["fault_metrics"],
            "telemetry_series": telemetry_bundle["telemetry_series"],
            "evidence_points": telemetry_bundle["evidence_points"],
            "logs": telemetry_bundle["logs"],
        },
        "event": serialize_incident_event(created_event),
        "audit_log_id": str(created_audit["id"]),
        "notes": {
            "simulated_environment": True,
            "gemini_connected": False,
            "execution_performed": False,
        },
    }
