"""
Canonical MVP scenario definitions for VIGILOPS.

Aligns directly with:
- Database seed migration: `backend/database/migrations/002_seed_services_and_runbooks.sql`
- Frontend scenario definitions: `lib/simulation/scenarios.ts` and `lib/simulation/runbooks.ts`

Only the 5 finalized MVP scenario keys are permitted.
"""

from dataclasses import dataclass
from typing import Literal

ScenarioKey = Literal[
    "high_cpu",
    "low_disk",
    "service_unavailable",
    "high_memory",
    "api_latency",
]


@dataclass(frozen=True, slots=True)
class ScenarioDefinition:
    """Backend-authoritative configuration for an executable MVP scenario."""

    scenario_key: ScenarioKey
    code: str
    title: str
    category: str
    affected_service_slug: str
    affected_service_name: str
    runbook_code: str
    action_key: str
    fault_label: str
    detection_summary: str
    description: str
    business_impact: str
    primary_metric_label: str
    recovery_threshold_label: str
    default_symptoms: tuple[str, ...]


SCENARIO_DEFINITIONS: dict[ScenarioKey, ScenarioDefinition] = {
    "high_cpu": ScenarioDefinition(
        scenario_key="high_cpu",
        code="Scenario 01",
        title="High CPU Utilization",
        category="Performance",
        affected_service_slug="payment-api",
        affected_service_name="Payment API",
        runbook_code="RB-CPU-001",
        action_key="mitigate_test_workload",
        fault_label="CPU saturation",
        detection_summary="CPU threshold exceeded (> 90% sustained)",
        description="Sustained CPU saturation is affecting Payment API performance in simulated infrastructure.",
        business_impact=(
            "Payment authorization throughput is severely degraded with elevated checkout latency and timeout risk."
        ),
        primary_metric_label="CPU Utilization",
        recovery_threshold_label="CPU < 65% and latency < 350 ms",
        default_symptoms=(
            "CPU utilization 96.8%",
            "Elevated API latency (2.8 seconds)",
            "Increased active requests (1,842)",
        ),
    ),
    "low_disk": ScenarioDefinition(
        scenario_key="low_disk",
        code="Scenario 02",
        title="Critically Low Disk Space",
        category="Capacity",
        affected_service_slug="inventory-database",
        affected_service_name="Inventory Database",
        runbook_code="RB-DISK-001",
        action_key="cleanup_simulated_logs",
        fault_label="Critically low available storage",
        detection_summary="Disk utilization threshold exceeded (> 95% used)",
        description=(
            "Inventory Database storage capacity is critically low in simulated infrastructure, causing write-ahead log pressure."
        ),
        business_impact=(
            "Inventory stock updates risk write stalls if diagnostic logs are not safely rotated."
        ),
        primary_metric_label="Disk Utilization",
        recovery_threshold_label="Disk utilization < 75%",
        default_symptoms=(
            "Disk utilization 97.2%",
            "Reduced free storage (2.8% remaining)",
            "Database write pressure and elevated commit latency",
        ),
    ),
    "service_unavailable": ScenarioDefinition(
        scenario_key="service_unavailable",
        code="Scenario 03",
        title="Service Unavailable",
        category="Service Outage",
        affected_service_slug="authentication-service",
        affected_service_name="Authentication Service",
        runbook_code="RB-SVC-001",
        action_key="restart_managed_service",
        fault_label="Service health-check failure",
        detection_summary="Health-check probes failing consecutively",
        description=(
            "Authentication Service is failing readiness and liveness probes with connection errors in simulated infrastructure."
        ),
        business_impact=(
            "User logins and token validation requests are failing across downstream enterprise services."
        ),
        primary_metric_label="Health Check & Error Rate",
        recovery_threshold_label="Health checks passing and error rate < 1%",
        default_symptoms=(
            "Health checks failing (0/3 probes passing)",
            "Service unavailable (Outage)",
            "Elevated connection errors (48.5% error rate)",
        ),
    ),
    "high_memory": ScenarioDefinition(
        scenario_key="high_memory",
        code="Scenario 04",
        title="High Memory Utilization",
        category="Capacity",
        affected_service_slug="application-server",
        affected_service_name="Application Server",
        runbook_code="RB-MEM-001",
        action_key="mitigate_test_workload",
        fault_label="Memory pressure",
        detection_summary="Heap and resident memory threshold exceeded (> 90%)",
        description=(
            "Application Server memory pressure is rising with frequent garbage-collection pauses in simulated infrastructure."
        ),
        business_impact=(
            "Application requests experience response-time degradation and risk worker OOM termination."
        ),
        primary_metric_label="Memory Utilization",
        recovery_threshold_label="Memory < 70% and latency < 350 ms",
        default_symptoms=(
            "Memory utilization 94.5%",
            "Degraded response time (1,120 ms)",
            "Elevated worker memory pressure",
        ),
    ),
    "api_latency": ScenarioDefinition(
        scenario_key="api_latency",
        code="Scenario 05",
        title="API Latency Spike",
        category="Performance",
        affected_service_slug="payment-api",
        affected_service_name="Payment API",
        runbook_code="RB-API-001",
        action_key="mitigate_simulated_traffic",
        fault_label="API response degradation",
        detection_summary="Average API response latency exceeded 2.0s SLA",
        description=(
            "Payment API response times and queued requests spiked above SLA thresholds in simulated infrastructure."
        ),
        business_impact=(
            "Checkout and payment confirmation responses are delayed across active user sessions."
        ),
        primary_metric_label="API Latency",
        recovery_threshold_label="Average latency < 350 ms and queue < 30",
        default_symptoms=(
            "Average response latency 2.8 seconds",
            "Elevated p95 latency (4.1 seconds)",
            "Increased request queue depth (318 queued)",
        ),
    ),
}

ORDERED_SCENARIO_KEYS: tuple[ScenarioKey, ...] = (
    "high_cpu",
    "low_disk",
    "service_unavailable",
    "high_memory",
    "api_latency",
)


class UnknownScenarioError(ValueError):
    """Raised when a requested scenario key is not part of the 5 MVP scenarios."""


def list_scenarios() -> list[ScenarioDefinition]:
    """Return all 5 MVP scenario definitions in canonical display order."""
    return [SCENARIO_DEFINITIONS[key] for key in ORDERED_SCENARIO_KEYS]


def get_scenario_definition(scenario_key: str) -> ScenarioDefinition:
    """Validate and return the backend ScenarioDefinition for `scenario_key`."""
    normalized = scenario_key.strip() if isinstance(scenario_key, str) else ""
    definition = SCENARIO_DEFINITIONS.get(normalized)  # type: ignore[arg-type]
    if definition is None:
        allowed = ", ".join(ORDERED_SCENARIO_KEYS)
        raise UnknownScenarioError(
            f"Unsupported scenario_key '{scenario_key}'. Allowed scenarios: {allowed}."
        )
    return definition
