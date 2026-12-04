"""
Backend-authoritative incident priority calculation and policy enforcement.

Never trusts frontend-supplied priorities, approval modes, or execution
permissions. Enforces the VIGILOPS safety model aligned with
`001_initial_schema.sql`:
- P1: strictly human-led only; never automated approval or execution.
- P2 / P3: human approval required before any execution.
- P4: automatic execution permitted ONLY when the matched runbook explicitly
  declares `auto_executable = true`, `risk_level = 'low'`,
  `approval_policy = 'auto_if_low_risk_p4'`, and an allowlist object entry
  with `"auto_executable": true`.
"""

from dataclasses import dataclass
from typing import Any, Literal

from app.services.scenarios import ScenarioKey
from app.services.telemetry_service import ServiceTelemetrySnapshot

Priority = Literal["P1", "P2", "P3", "P4"]
PolicyMode = Literal["human_led_only", "approval_required", "p4_auto_approved"]


@dataclass(frozen=True, slots=True)
class PriorityDecision:
    """Backend-computed incident priority and rationale."""

    priority: Priority
    rationale: str


@dataclass(frozen=True, slots=True)
class PolicyEvaluation:
    """Backend policy evaluation derived from incident priority and runbook record."""

    priority: Priority
    risk_level: str
    runbook_approval_policy: str
    effective_mode: PolicyMode
    human_led_only: bool
    requires_human_approval: bool
    auto_execution_permitted: bool
    action_allowlisted: bool
    action_auto_executable: bool
    rationale: str


def calculate_incident_priority(
    scenario_key: ScenarioKey,
    metrics: ServiceTelemetrySnapshot,
) -> PriorityDecision:
    """
    Calculate deterministic incident priority from scenario and simulated metrics.

    Rules match the VIGILOPS MVP policy baseline:
    - `service_unavailable` with failing health checks / outage -> P1
    - `high_cpu` on tier-1 Payment API with >= 95% CPU and >= 2000ms latency -> P1
    - `low_disk` with >= 95% disk usage -> P2
    - `high_memory` with >= 90% memory usage -> P2
    - `api_latency` with healthy compute baseline -> P3 (or P4 if mild < 1500ms)
    """
    if scenario_key == "service_unavailable":
        if not metrics.health_check_passing or metrics.health == "outage":
            return PriorityDecision(
                priority="P1",
                rationale=(
                    "Authentication Service health checks are failing completely (outage). "
                    "P1 policy enforces human-led incident command and blocks automated approval or execution."
                ),
            )
        return PriorityDecision(
            priority="P2",
            rationale="Authentication Service degradation detected; operator approval required.",
        )

    if scenario_key == "high_cpu":
        if metrics.cpu_pct >= 95.0 and metrics.latency_ms >= 2000:
            return PriorityDecision(
                priority="P1",
                rationale=(
                    f"Critical Payment API compute saturation ({metrics.cpu_pct:.1f}% CPU, "
                    f"{metrics.latency_ms} ms latency) threatens active transactions. "
                    "P1 policy enforces human-led handling with zero automatic execution."
                ),
            )
        if metrics.cpu_pct >= 90.0:
            return PriorityDecision(
                priority="P2",
                rationale="Payment API CPU saturation >= 90% requires P2 human approval.",
            )
        return PriorityDecision(
            priority="P3",
            rationale="Moderate CPU elevation requires P3 human approval.",
        )

    if scenario_key == "low_disk":
        if metrics.disk_used_pct >= 95.0:
            return PriorityDecision(
                priority="P2",
                rationale=(
                    f"Inventory Database disk usage at {metrics.disk_used_pct:.1f}% creates imminent "
                    "write-stall risk. P2 policy requires explicit human approval before log cleanup."
                ),
            )
        return PriorityDecision(
            priority="P3",
            rationale="Elevated database disk consumption requires P3 operator approval.",
        )

    if scenario_key == "high_memory":
        if metrics.memory_pct >= 90.0:
            return PriorityDecision(
                priority="P2",
                rationale=(
                    f"Application Server memory utilization at {metrics.memory_pct:.1f}% degrades "
                    "response latency. P2 policy requires operator approval prior to workload mitigation."
                ),
            )
        return PriorityDecision(
            priority="P3",
            rationale="Moderate memory pressure requires P3 operator approval.",
        )

    if scenario_key == "api_latency":
        if metrics.latency_ms >= 2000 or metrics.queue_depth >= 100:
            return PriorityDecision(
                priority="P3",
                rationale=(
                    f"Payment API latency spike ({metrics.latency_ms} ms average, {metrics.queue_depth} queued) "
                    "with healthy compute baseline. P3 policy requires operator approval before traffic mitigation."
                ),
            )
        return PriorityDecision(
            priority="P4",
            rationale="Minor low-risk Payment API latency bump eligible for P4 policy evaluation.",
        )

    raise ValueError(f"Unsupported scenario_key '{scenario_key}'.")


def inspect_allowlisted_action(
    allowlisted_actions: Any,
    action_key: str,
) -> tuple[bool, bool]:
    """
    Mirror `public.is_action_allowlisted` from `001_initial_schema.sql`.

    Returns `(is_allowlisted, is_auto_executable)`.
    """
    if not isinstance(allowlisted_actions, list) or not action_key:
        return (False, False)

    for entry in allowlisted_actions:
        if isinstance(entry, dict):
            entry_key = str(entry.get("action_key") or "").strip()
            if entry_key == action_key:
                auto_flag = entry.get("auto_executable") is True
                return (True, auto_flag)
        elif isinstance(entry, str) and entry.strip() == action_key:
            return (True, False)

    return (False, False)


def evaluate_incident_policy(
    priority_decision: PriorityDecision,
    runbook: dict[str, Any],
    action_key: str,
) -> PolicyEvaluation:
    """
    Evaluate binding safety policy from computed priority and seeded DB runbook.
    """
    priority = priority_decision.priority
    risk_level = str(runbook.get("risk_level") or "high")
    approval_policy = str(runbook.get("approval_policy") or "human_led_only")
    runbook_auto_exec = bool(runbook.get("auto_executable", False))
    allowlisted, action_auto = inspect_allowlisted_action(
        runbook.get("allowlisted_actions"),
        action_key,
    )

    if priority == "P1" or approval_policy == "human_led_only":
        reason = priority_decision.rationale
        if priority != "P1" and approval_policy == "human_led_only":
            reason = (
                f"{priority_decision.rationale} Runbook enforces human_led_only policy; "
                "automated approval and execution are blocked."
            )
        return PolicyEvaluation(
            priority=priority,
            risk_level=risk_level,
            runbook_approval_policy=approval_policy,
            effective_mode="human_led_only",
            human_led_only=True,
            requires_human_approval=False,
            auto_execution_permitted=False,
            action_allowlisted=allowlisted,
            action_auto_executable=False,
            rationale=reason,
        )

    if priority in ("P2", "P3"):
        return PolicyEvaluation(
            priority=priority,
            risk_level=risk_level,
            runbook_approval_policy=approval_policy,
            effective_mode="approval_required",
            human_led_only=False,
            requires_human_approval=True,
            auto_execution_permitted=False,
            action_allowlisted=allowlisted,
            action_auto_executable=False,
            rationale=priority_decision.rationale,
        )

    # Priority P4: auto-execution allowed ONLY when every runbook + allowlist guard holds.
    p4_auto_ok = (
        runbook_auto_exec
        and risk_level == "low"
        and approval_policy == "auto_if_low_risk_p4"
        and allowlisted
        and action_auto
    )
    if p4_auto_ok:
        return PolicyEvaluation(
            priority=priority,
            risk_level=risk_level,
            runbook_approval_policy=approval_policy,
            effective_mode="p4_auto_approved",
            human_led_only=False,
            requires_human_approval=False,
            auto_execution_permitted=True,
            action_allowlisted=allowlisted,
            action_auto_executable=True,
            rationale=(
                "P4 low-risk incident with explicitly allowlisted auto-executable runbook action; "
                "eligible for p4_auto_approved execution."
            ),
        )

    return PolicyEvaluation(
        priority=priority,
        risk_level=risk_level,
        runbook_approval_policy=approval_policy,
        effective_mode="approval_required",
        human_led_only=False,
        requires_human_approval=True,
        auto_execution_permitted=False,
        action_allowlisted=allowlisted,
        action_auto_executable=False,
        rationale=(
            "P4 incident does not satisfy all auto-execution safety conditions; "
            "human approval required."
        ),
    )
