"""Incident retrieval API routes backed by Supabase."""

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.db.repositories import DatabaseRepositoryError
from app.schemas.incident import (
    IncidentAnalyzeResponse,
    IncidentDetailResponse,
    IncidentListResponse,
    IncidentPriority,
    IncidentSourceType,
    IncidentStatus,
    IncidentType,
)
from app.schemas.remediation import (
    ApprovalActionResponse,
    ApprovalCreateRequest,
    ApprovalListResponse,
    ExecutionListResponse,
    IncidentEscalateRequest,
    IncidentLifecycleResponse,
    IncidentResolveRequest,
    RemediationExecuteRequest,
    RemediationExecuteResponse,
)
from app.security import verify_operator_api_key
from app.services.ai_analysis_service import (
    AnalysisDependencyError,
    GeminiConfigurationError,
    GeminiMalformedOutputError,
    GeminiTimeoutError,
    GeminiUpstreamError,
    IncidentImmutableError,
    InvalidRecommendedActionError,
    analyze_incident_with_gemini,
)
from app.services.approval_service import (
    ActionValidationError,
    ApprovalConflictError,
    ApprovalDependencyError,
    ApprovalPartialFailureError,
    PolicyViolationError,
    list_incident_approvals,
    request_approval,
)
from app.services.incident_service import (
    IncidentNotFoundError,
    get_incident_detail_with_relations,
    list_incidents_with_relations,
)
from app.services.remediation_service import (
    RemediationConflictError,
    RemediationDependencyError,
    RemediationPartialFailureError,
    RemediationValidationError,
    escalate_incident,
    execute_incident_remediation,
    list_incident_executions,
    resolve_incident_manually,
)
from app.supabase_client import SupabaseClientDep

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/incidents",
    tags=["incidents"],
    dependencies=[Depends(verify_operator_api_key)],
)


@router.get("", response_model=IncidentListResponse)
def list_incidents_endpoint(
    supabase: SupabaseClientDep,
    priority: IncidentPriority | None = Query(default=None),
    status_filter: IncidentStatus | None = Query(default=None, alias="status"),
    incident_type: IncidentType | None = Query(default=None),
    source_type: IncidentSourceType | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> IncidentListResponse:
    """List incidents ordered newest-first with optional filtering."""
    try:
        result = list_incidents_with_relations(
            supabase,
            priority=priority,
            status=status_filter,
            incident_type=incident_type,
            source_type=source_type,
            limit=limit,
            offset=offset,
        )
    except Exception as exc:
        logger.warning("Incident list query failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to retrieve incidents from Supabase.",
        ) from None

    return IncidentListResponse.model_validate(result)


@router.get("/{incident_id}", response_model=IncidentDetailResponse)
def get_incident_endpoint(
    incident_id: str,
    supabase: SupabaseClientDep,
) -> IncidentDetailResponse:
    """Retrieve a single incident (by UUID or `incident_key`) and its timeline events."""
    normalized_id = incident_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="incident_id must not be empty.",
        )

    try:
        result = get_incident_detail_with_relations(supabase, normalized_id)
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except Exception as exc:
        logger.warning("Incident detail query failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to retrieve incident details from Supabase.",
        ) from None

    return IncidentDetailResponse.model_validate(result)


@router.post("/{incident_id}/analyze", response_model=IncidentAnalyzeResponse)
def analyze_incident_endpoint(
    incident_id: str,
    request: Request,
    supabase: SupabaseClientDep,
) -> IncidentAnalyzeResponse:
    """
    Explicitly analyze a persisted incident using Google Gemini (advisory only).

    Validates structured output, enforces matched-runbook action allowlist
    constraints, preserves backend-owned incident priority and P1 human-led
    policy, and persists analysis + timeline event + audit log in Supabase.
    """
    normalized_id = incident_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="incident_id must not be empty.",
        )

    client_host = request.client.host if request.client else None

    try:
        result = analyze_incident_with_gemini(
            supabase,
            normalized_id,
            source_ip=client_host,
        )
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except IncidentImmutableError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from None
    except GeminiConfigurationError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from None
    except AnalysisDependencyError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None
    except InvalidRecommendedActionError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None
    except GeminiTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=str(exc),
        ) from None
    except (GeminiMalformedOutputError, GeminiUpstreamError) as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from None
    except DatabaseRepositoryError as exc:
        logger.warning("Gemini analysis persistence failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to persist Gemini incident analysis.",
        ) from None
    except Exception as exc:
        logger.warning("Unexpected error during incident analysis (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to complete incident analysis.",
        ) from None

    return IncidentAnalyzeResponse.model_validate(result)


@router.post("/{incident_id}/approvals", response_model=ApprovalActionResponse)
def request_incident_approval_endpoint(
    incident_id: str,
    payload: ApprovalCreateRequest,
    request: Request,
    supabase: SupabaseClientDep,
) -> ApprovalActionResponse:
    """Request human approval for an allowlisted remediation action on an incident."""
    normalized_id = incident_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="incident_id must not be empty.",
        )

    client_host = request.client.host if request.client else None

    try:
        result = request_approval(
            supabase,
            normalized_id,
            action_key=payload.action_key,
            action_parameters=payload.action_parameters,
            requested_by=payload.requested_by,
            justification=payload.justification,
            expires_in_minutes=payload.expires_in_minutes,
            source_ip=client_host,
        )
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except PolicyViolationError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from None
    except ApprovalConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from None
    except (ActionValidationError, ApprovalDependencyError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None
    except (ApprovalPartialFailureError, DatabaseRepositoryError) as exc:
        logger.warning("Approval request persistence failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to persist approval request completely.",
        ) from None
    except Exception as exc:
        logger.warning("Unexpected error requesting approval (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to create approval request.",
        ) from None

    return ApprovalActionResponse.model_validate(result)


@router.get("/{incident_id}/approvals", response_model=ApprovalListResponse)
def list_incident_approvals_endpoint(
    incident_id: str,
    supabase: SupabaseClientDep,
) -> ApprovalListResponse:
    """List approval requests associated with a single incident."""
    normalized_id = incident_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="incident_id must not be empty.",
        )

    try:
        result = list_incident_approvals(supabase, normalized_id)
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except Exception as exc:
        logger.warning("Incident approval list query failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to retrieve incident approvals from Supabase.",
        ) from None

    return ApprovalListResponse.model_validate(result)


@router.post("/{incident_id}/remediate", response_model=RemediationExecuteResponse)
def remediate_incident_endpoint(
    incident_id: str,
    payload: RemediationExecuteRequest,
    request: Request,
    supabase: SupabaseClientDep,
) -> RemediationExecuteResponse:
    """
    Execute an allowlisted simulated remediation action and run independent
    post-action recovery verification against the matched runbook's criteria.
    """
    normalized_id = incident_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="incident_id must not be empty.",
        )

    client_host = request.client.host if request.client else None

    try:
        result = execute_incident_remediation(
            supabase,
            normalized_id,
            action_key=payload.action_key,
            action_parameters=payload.action_parameters,
            approval_id=payload.approval_id,
            triggered_by=payload.triggered_by,
            source_ip=client_host,
        )
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except PolicyViolationError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from None
    except RemediationConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from None
    except (ActionValidationError, RemediationDependencyError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None
    except (RemediationPartialFailureError, DatabaseRepositoryError) as exc:
        logger.warning("Remediation execution persistence failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Controlled remediation failed during persistence.",
        ) from None
    except Exception as exc:
        logger.warning("Unexpected error during remediation (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to execute controlled remediation.",
        ) from None

    return RemediationExecuteResponse.model_validate(result)


@router.get("/{incident_id}/executions", response_model=ExecutionListResponse)
def list_incident_executions_endpoint(
    incident_id: str,
    supabase: SupabaseClientDep,
) -> ExecutionListResponse:
    """List runbook execution attempts and verification records for an incident."""
    normalized_id = incident_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="incident_id must not be empty.",
        )

    try:
        result = list_incident_executions(supabase, normalized_id)
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except Exception as exc:
        logger.warning("Incident executions query failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to retrieve incident executions from Supabase.",
        ) from None

    return ExecutionListResponse.model_validate(result)


@router.post("/{incident_id}/resolve", response_model=IncidentLifecycleResponse)
def resolve_incident_endpoint(
    incident_id: str,
    payload: IncidentResolveRequest,
    request: Request,
    supabase: SupabaseClientDep,
) -> IncidentLifecycleResponse:
    """Manually resolve an incident (including human-led P1 incidents) after verifying recovery."""
    normalized_id = incident_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="incident_id must not be empty.",
        )

    client_host = request.client.host if request.client else None

    try:
        result = resolve_incident_manually(
            supabase,
            normalized_id,
            resolved_by=payload.resolved_by,
            recovery_verified=payload.recovery_verified,
            resolution_notes=payload.resolution_notes,
            source_ip=client_host,
        )
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except RemediationConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from None
    except (RemediationValidationError, RemediationDependencyError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None
    except (RemediationPartialFailureError, DatabaseRepositoryError) as exc:
        logger.warning("Manual resolution persistence failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to persist incident resolution completely.",
        ) from None
    except Exception as exc:
        logger.warning("Unexpected error resolving incident (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to resolve incident.",
        ) from None

    return IncidentLifecycleResponse.model_validate(result)


@router.post("/{incident_id}/escalate", response_model=IncidentLifecycleResponse)
def escalate_incident_endpoint(
    incident_id: str,
    payload: IncidentEscalateRequest,
    request: Request,
    supabase: SupabaseClientDep,
) -> IncidentLifecycleResponse:
    """Escalate an unresolved incident to human-led engineering command."""
    normalized_id = incident_id.strip()
    if not normalized_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="incident_id must not be empty.",
        )

    client_host = request.client.host if request.client else None

    try:
        result = escalate_incident(
            supabase,
            normalized_id,
            escalated_by=payload.escalated_by,
            reason=payload.reason,
            source_ip=client_host,
        )
    except IncidentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except RemediationConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from None
    except RemediationDependencyError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None
    except (RemediationPartialFailureError, DatabaseRepositoryError) as exc:
        logger.warning("Incident escalation persistence failed (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to persist incident escalation completely.",
        ) from None
    except Exception as exc:
        logger.warning("Unexpected error escalating incident (%s).", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to escalate incident.",
        ) from None

    return IncidentLifecycleResponse.model_validate(result)

