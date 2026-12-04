"""Pydantic schemas for incidents, related service/runbook summaries, and events."""

from typing import Any, Literal

from pydantic import BaseModel, Field

IncidentStatus = Literal[
    "detected",
    "triaging",
    "awaiting_approval",
    "executing",
    "verifying",
    "resolved",
    "failed",
    "escalated",
]

IncidentPriority = Literal["P1", "P2", "P3", "P4"]

IncidentSourceType = Literal["real_telemetry", "simulation", "email_alert"]

IncidentType = Literal[
    "high_cpu",
    "low_disk",
    "service_unavailable",
    "high_memory",
    "api_latency",
]


class ServiceSummarySchema(BaseModel):
    """Lightweight representation of a row from `public.services`."""

    id: str
    slug: str
    name: str
    service_type: str
    environment: str
    status: str
    host_identifier: str | None = None
    owner_team: str | None = None


class RunbookSummarySchema(BaseModel):
    """Lightweight representation of a row from `public.runbooks`."""

    id: str
    code: str
    name: str
    incident_type: str
    risk_level: str
    approval_policy: str
    auto_executable: bool
    is_active: bool
    version: int


class IncidentEventResponse(BaseModel):
    """Chronological timeline entry from `public.incident_events`."""

    id: str
    incident_id: str
    event_type: str
    actor_type: str
    actor_identifier: str
    summary: str
    details: dict[str, Any] = Field(default_factory=dict)
    occurred_at: str
    created_at: str


class IncidentResponse(BaseModel):
    """Serialized incident record matching `public.incidents`."""

    id: str
    incident_key: str
    title: str
    description: str
    incident_type: IncidentType
    priority: IncidentPriority
    status: IncidentStatus
    source_type: IncidentSourceType
    simulated: bool
    agent_identifier: str
    service_id: str | None = None
    matched_runbook_id: str | None = None
    service: ServiceSummarySchema | None = None
    matched_runbook: RunbookSummarySchema | None = None
    telemetry_evidence: dict[str, Any] = Field(default_factory=dict)
    ai_analysis: dict[str, Any] = Field(default_factory=dict)
    ai_recommendations: list[Any] = Field(default_factory=list)
    recovery_verified: bool
    recovery_verified_at: str | None = None
    resolution_notes: str | None = None
    detected_at: str
    resolved_at: str | None = None
    created_at: str
    updated_at: str


class IncidentDetailResponse(BaseModel):
    """Full incident response including chronological `incident_events`."""

    incident: IncidentResponse
    events: list[IncidentEventResponse] = Field(default_factory=list)


class IncidentListResponse(BaseModel):
    """Paginated list of incidents."""

    items: list[IncidentResponse] = Field(default_factory=list)
    total: int
    limit: int
    offset: int


class GeminiIncidentAnalysisSchema(BaseModel):
    """Validated structured JSON output produced by Gemini for incident triage."""

    summary: str = Field(..., min_length=1, max_length=2000)
    likely_root_cause: str = Field(..., min_length=1, max_length=2000)
    evidence: list[str] = Field(..., min_length=1, max_length=20)
    impact_assessment: str = Field(..., min_length=1, max_length=2000)
    recommended_runbook: str = Field(..., min_length=1, max_length=200)
    recommended_action_key: str = Field(..., min_length=1, max_length=64)
    confidence: float = Field(..., ge=0.0, le=1.0)
    limitations: list[str] = Field(..., min_length=1, max_length=20)


class IncidentAnalysisPolicySummary(BaseModel):
    """Backend-enforced policy context preserved alongside advisory AI output."""

    advisory_only: bool = True
    priority: IncidentPriority
    incident_status: IncidentStatus
    effective_mode: str
    human_led_only: bool
    requires_human_approval: bool
    auto_execution_permitted: bool
    action_allowlisted: bool


class IncidentAnalyzeResponse(BaseModel):
    """Response returned by `POST /api/v1/incidents/{incident_id}/analyze`."""

    incident_id: str
    incident_key: str
    persisted: bool = True
    provider: str = "google_gemini"
    model: str
    analyzed_at: str
    analysis: GeminiIncidentAnalysisSchema
    policy: IncidentAnalysisPolicySummary
    event: IncidentEventResponse
    audit_log_id: str
