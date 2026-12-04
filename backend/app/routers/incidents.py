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
from app.services.incident_service import (
    IncidentNotFoundError,
    get_incident_detail_with_relations,
    list_incidents_with_relations,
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

