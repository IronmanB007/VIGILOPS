"""Pydantic request and response schemas for Phase 4 approvals, remediation, and recovery."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.incident import IncidentEventResponse, IncidentPriority, IncidentResponse

ApprovalStatus = Literal["pending", "approved", "rejected", "expired"]
ApprovalDecisionType = Literal["approve", "reject"]
ExecutionMode = Literal["human_approved", "p4_auto_approved"]
ExecutionStatus = Literal["queued", "running", "succeeded", "failed", "cancelled"]
VerificationStatus = Literal["unverified", "passed", "failed"]


def _validate_non_blank_str(value: str, field_name: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        raise ValueError(f"{field_name} must not be empty or whitespace.")
    return trimmed


class ApprovalCreateRequest(BaseModel):
    """Operator request to create a pending human approval for an allowlisted action."""

    model_config = ConfigDict(extra="forbid")

    action_key: str = Field(..., min_length=2, max_length=64, pattern=r"^[a-z0-9][a-z0-9_:-]{1,63}$")
    action_parameters: dict[str, Any] = Field(default_factory=dict)
    requested_by: str = Field(..., min_length=2, max_length=120)
    justification: str | None = Field(default=None, max_length=1000)
    expires_in_minutes: int | None = Field(default=60, ge=1, le=10080)

    @field_validator("requested_by")
    @classmethod
    def _clean_requested_by(cls, value: str) -> str:
        return _validate_non_blank_str(value, "requested_by")

    @field_validator("justification")
    @classmethod
    def _clean_justification(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        return trimmed or None


class ApprovalDecisionRequest(BaseModel):
    """Human reviewer decision (approve or reject) on a pending approval request."""

    model_config = ConfigDict(extra="forbid")

    decision: ApprovalDecisionType
    reviewer_identifier: str = Field(..., min_length=2, max_length=120)
    decision_notes: str | None = Field(default=None, max_length=1000)

    @field_validator("reviewer_identifier")
    @classmethod
    def _clean_reviewer(cls, value: str) -> str:
        return _validate_non_blank_str(value, "reviewer_identifier")

    @field_validator("decision_notes")
    @classmethod
    def _clean_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        return trimmed or None


class ApprovalResponse(BaseModel):
    """Serialized approval record matching `public.approvals`."""

    id: str
    incident_id: str
    runbook_id: str
    runbook_version: int
    priority_snapshot: Literal["P2", "P3", "P4"]
    requested_action_key: str
    requested_action_summary: str
    action_parameters: dict[str, Any] = Field(default_factory=dict)
    risk_level: str
    justification: str | None = None
    status: ApprovalStatus
    requested_by: str
    reviewer_identifier: str | None = None
    decision_notes: str | None = None
    requested_at: str
    expires_at: str | None = None
    decided_at: str | None = None
    created_at: str
    updated_at: str


class ApprovalActionResponse(BaseModel):
    """Response returned when requesting or deciding an approval."""

    approval: ApprovalResponse
    incident: IncidentResponse
    event: IncidentEventResponse
    audit_log_id: str


class ApprovalListResponse(BaseModel):
    """List of approval requests with pagination totals."""

    items: list[ApprovalResponse] = Field(default_factory=list)
    total: int
    limit: int = 50
    offset: int = 0


class RemediationExecuteRequest(BaseModel):
    """Request to execute a controlled, allowlisted simulated remediation action."""

    model_config = ConfigDict(extra="forbid")

    action_key: str = Field(..., min_length=2, max_length=64, pattern=r"^[a-z0-9][a-z0-9_:-]{1,63}$")
    action_parameters: dict[str, Any] = Field(default_factory=dict)
    approval_id: str | None = Field(default=None, min_length=1, max_length=64)
    triggered_by: str = Field(..., min_length=2, max_length=120)

    @field_validator("triggered_by")
    @classmethod
    def _clean_triggered_by(cls, value: str) -> str:
        return _validate_non_blank_str(value, "triggered_by")

    @field_validator("approval_id")
    @classmethod
    def _clean_approval_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        return trimmed or None


class VerificationCheckSchema(BaseModel):
    """Outcome of one post-action runbook verification criterion."""

    metric: str
    operator: str
    expected: Any
    actual: Any = None
    passed: bool
    label: str | None = None


class VerificationSummarySchema(BaseModel):
    """Independent post-action recovery verification summary."""

    simulated: bool = True
    passed: bool
    checks: list[VerificationCheckSchema] = Field(default_factory=list)
    failed_checks: list[VerificationCheckSchema] = Field(default_factory=list)
    post_action_metrics: dict[str, Any] = Field(default_factory=dict)
    rollback_steps: list[str] = Field(default_factory=list)
    verified_at: str


class RunbookExecutionResponse(BaseModel):
    """Serialized execution record matching `public.runbook_executions`."""

    id: str
    incident_id: str
    runbook_id: str
    runbook_version: int
    approval_id: str | None = None
    execution_mode: ExecutionMode
    action_key: str
    action_parameters: dict[str, Any] = Field(default_factory=dict)
    status: ExecutionStatus
    verification_status: VerificationStatus
    triggered_by: str
    target_agent_identifier: str
    execution_result: dict[str, Any] = Field(default_factory=dict)
    verification_result: dict[str, Any] = Field(default_factory=dict)
    rollback_result: dict[str, Any] = Field(default_factory=dict)
    error_message: str | None = None
    queued_at: str
    started_at: str | None = None
    completed_at: str | None = None
    verified_at: str | None = None
    created_at: str
    updated_at: str


class ExecutionListResponse(BaseModel):
    """List of runbook executions for an incident."""

    incident_id: str
    items: list[RunbookExecutionResponse] = Field(default_factory=list)
    total: int


class RemediationExecuteResponse(BaseModel):
    """Complete result returned by `POST /api/v1/incidents/{incident_id}/remediate`."""

    simulated: bool = True
    incident: IncidentResponse
    execution: RunbookExecutionResponse
    verification: VerificationSummarySchema | None = None
    recovered: bool
    events: list[IncidentEventResponse] = Field(default_factory=list)
    audit_log_id: str


class IncidentResolveRequest(BaseModel):
    """Human-led or verified manual incident closure payload."""

    model_config = ConfigDict(extra="forbid")

    resolved_by: str = Field(..., min_length=2, max_length=120)
    recovery_verified: bool
    resolution_notes: str = Field(..., min_length=10, max_length=2000)

    @field_validator("resolved_by")
    @classmethod
    def _clean_resolved_by(cls, value: str) -> str:
        return _validate_non_blank_str(value, "resolved_by")

    @field_validator("resolution_notes")
    @classmethod
    def _clean_resolution_notes(cls, value: str) -> str:
        cleaned = _validate_non_blank_str(value, "resolution_notes")
        if len(cleaned) < 10:
            raise ValueError("resolution_notes must be at least 10 non-whitespace characters.")
        return cleaned


class IncidentEscalateRequest(BaseModel):
    """Explicit incident escalation payload."""

    model_config = ConfigDict(extra="forbid")

    escalated_by: str = Field(..., min_length=2, max_length=120)
    reason: str = Field(..., min_length=5, max_length=1000)

    @field_validator("escalated_by")
    @classmethod
    def _clean_escalated_by(cls, value: str) -> str:
        return _validate_non_blank_str(value, "escalated_by")

    @field_validator("reason")
    @classmethod
    def _clean_reason(cls, value: str) -> str:
        cleaned = _validate_non_blank_str(value, "reason")
        if len(cleaned) < 5:
            raise ValueError("reason must be at least 5 non-whitespace characters.")
        return cleaned


class IncidentLifecycleResponse(BaseModel):
    """Response returned by `/resolve` and `/escalate` endpoints."""

    incident: IncidentResponse
    events: list[IncidentEventResponse] = Field(default_factory=list)
    audit_log_id: str
