"""Pydantic schemas for simulation scenarios and controlled simulation launch."""

from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.incident import (
    IncidentEventResponse,
    IncidentResponse,
    RunbookSummarySchema,
    ServiceSummarySchema,
)
from app.services.scenarios import ScenarioKey


class ScenarioDefinitionResponse(BaseModel):
    """Public metadata for one of the 5 executable MVP scenarios."""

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
    default_symptoms: list[str]
    simulated: bool = True


class ScenarioListResponse(BaseModel):
    """List of the 5 available simulation scenarios."""

    items: list[ScenarioDefinitionResponse]
    total: int


class SimulationLaunchRequest(BaseModel):
    """
    Request payload for `POST /api/v1/simulations/launch`.

    Only `scenario_key` is accepted; priority, service_id, runbook_id, status,
    and action_key are derived server-side and extra client fields are rejected.
    """

    model_config = ConfigDict(extra="forbid")

    scenario_key: ScenarioKey


class ServiceTelemetrySnapshotSchema(BaseModel):
    """Point-in-time simulated telemetry snapshot."""

    service_slug: str
    service_name: str
    health: str
    cpu_pct: float
    memory_pct: float
    disk_used_pct: float
    latency_ms: int
    active_requests: int
    error_rate_pct: float
    health_check_passing: bool
    queue_depth: int
    simulated: bool = True
    active_incident_key: str | None = None
    active_fault_key: str | None = None


class TelemetryPointSchema(BaseModel):
    """Single point in a simulated telemetry time series."""

    tick: int
    timestamp: str
    label: str
    cpu_pct: float
    memory_pct: float
    disk_used_pct: float
    latency_ms: int
    active_requests: int
    error_rate_pct: float
    simulated: bool = True


class SimulatedTelemetryBundleSchema(BaseModel):
    """Complete simulated telemetry payload returned on simulation launch."""

    simulated: bool = True
    source_label: str = "SIMULATED_TELEMETRY"
    simulation_id: str
    baseline_metrics: ServiceTelemetrySnapshotSchema
    fault_metrics: ServiceTelemetrySnapshotSchema
    telemetry_series: list[TelemetryPointSchema]
    evidence_points: list[str]
    logs: list[str]


class PolicyEvaluationSchema(BaseModel):
    """Backend-enforced priority and execution policy summary."""

    priority: str
    risk_level: str
    runbook_approval_policy: str
    effective_mode: str
    human_led_only: bool
    requires_human_approval: bool
    auto_execution_permitted: bool
    action_allowlisted: bool
    action_auto_executable: bool
    rationale: str


class SimulationLaunchResponse(BaseModel):
    """Structured response returned after creating a simulated incident."""

    simulated: bool = True
    simulation_id: str
    incident: IncidentResponse
    service: ServiceSummarySchema
    runbook: RunbookSummarySchema
    policy: PolicyEvaluationSchema
    telemetry: SimulatedTelemetryBundleSchema
    event: IncidentEventResponse
    audit_log_id: str | None = None
    notes: dict[str, Any] = Field(default_factory=dict)
